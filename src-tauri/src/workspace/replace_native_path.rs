// Replacement history must retain native names across restarts. Display strings
// and serde's UTF-8 PathBuf representation cannot authorize a filesystem write.
use super::paths::{self, Identity, Node};
use crate::files::FileError;
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(
    tag = "platform",
    content = "units",
    rename_all = "camelCase",
    deny_unknown_fields
)]
pub enum NativePath {
    Unix(Vec<u8>),
    Windows(Vec<u16>),
}

impl NativePath {
    pub fn from_path(path: &Path) -> Self {
        Self::from_os_str(path.as_os_str())
    }

    pub(super) fn from_os_str(value: &OsStr) -> Self {
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            Self::Unix(value.as_bytes().to_vec())
        }
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStrExt;
            Self::Windows(value.encode_wide().collect())
        }
    }

    pub fn to_path(&self) -> Result<PathBuf, FileError> {
        #[cfg(unix)]
        if let Self::Unix(bytes) = self {
            use std::os::unix::ffi::OsStringExt;
            if !bytes.contains(&0) {
                return Ok(std::ffi::OsString::from_vec(bytes.clone()).into());
            }
        }
        #[cfg(windows)]
        if let Self::Windows(units) = self {
            use std::os::windows::ffi::OsStringExt;
            if !units.contains(&0) {
                return Ok(std::ffi::OsString::from_wide(units).into());
            }
        }
        Err(FileError::new(
            "workspaceReplaceBackupCorrupt",
            "invalid native path platform or units",
        ))
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoredNode {
    pub relative: NativePath,
    pub chain: Vec<(NativePath, Identity)>,
    pub is_directory: bool,
}

impl StoredNode {
    pub fn from_node(node: &Node) -> Self {
        Self {
            relative: NativePath::from_path(&node.relative),
            chain: node
                .chain
                .iter()
                .map(|(name, identity)| (NativePath::from_os_str(name), *identity))
                .collect(),
            is_directory: node.is_directory,
        }
    }

    pub fn to_node(&self) -> Result<Node, FileError> {
        let relative = self.relative.to_path()?;
        paths::check_relative(&relative)?;
        let components: Vec<_> = relative.components().collect();
        if components.len() != self.chain.len() || (components.is_empty() && !self.is_directory) {
            return Err(FileError::new(
                "workspaceReplaceBackupCorrupt",
                "invalid node chain length",
            ));
        }
        let mut chain = Vec::with_capacity(self.chain.len());
        for ((stored_name, identity), component) in self.chain.iter().zip(components) {
            let name = stored_name.to_path()?;
            paths::check_relative(&name)?;
            if name.components().count() != 1 || name.as_os_str() != component.as_os_str() {
                return Err(FileError::new(
                    "workspaceReplaceBackupCorrupt",
                    "node name differs from relative path",
                ));
            }
            chain.push((name.into_os_string(), *identity));
        }
        Ok(Node {
            relative,
            chain,
            is_directory: self.is_directory,
        })
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        ffi::OsString,
        os::unix::ffi::{OsStrExt, OsStringExt},
    };

    // APFS rejects these names on disk. Verify their serialized representation
    // independently here; the actual file-operation tests remain Linux-only.
    #[test]
    fn native_units_with_equal_lossy_names_roundtrip_without_aliasing() {
        let temporary = tempfile::tempdir().unwrap();
        let metadata =
            cap_std::fs::Metadata::from_just_metadata(std::fs::metadata(temporary.path()).unwrap());
        let identity = Identity::of(&metadata);
        let mut values = vec![];
        for byte in [0xfe, 0xff] {
            let name = OsString::from_vec(vec![b'a', byte]);
            let node = Node {
                relative: PathBuf::from(&name),
                chain: vec![(name.clone(), identity)],
                is_directory: false,
            };
            let serialized = serde_json::to_string(&StoredNode::from_node(&node)).unwrap();
            let restored: StoredNode = serde_json::from_str(&serialized).unwrap();
            assert_eq!(restored.to_node().unwrap(), node);
            assert_eq!(
                restored.to_node().unwrap().relative.as_os_str().as_bytes(),
                name.as_bytes()
            );
            values.push((node.relative.to_string_lossy().into_owned(), serialized));
        }
        assert_eq!(values[0].0, values[1].0);
        assert_ne!(values[0].1, values[1].1);
        let root = PathBuf::from(OsString::from_vec(b"/workspace\xff".to_vec()));
        let encoded = serde_json::to_vec(&NativePath::from_path(&root)).unwrap();
        let restored: NativePath = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(restored.to_path().unwrap(), root);
    }

    #[test]
    fn foreign_platform_nul_and_inconsistent_nodes_are_rejected() {
        assert!(NativePath::Windows(vec![b'a' as u16]).to_path().is_err());
        assert!(NativePath::Unix(b"a\0b".to_vec()).to_path().is_err());
        let temporary = tempfile::tempdir().unwrap();
        let metadata =
            cap_std::fs::Metadata::from_just_metadata(std::fs::metadata(temporary.path()).unwrap());
        let identity = Identity::of(&metadata);
        for (path, names) in [
            ("../a", vec!["a"]),
            ("/a", vec!["a"]),
            ("a", vec!["b"]),
            ("a/b", vec!["a"]),
        ] {
            let node = StoredNode {
                relative: NativePath::from_path(Path::new(path)),
                chain: names
                    .iter()
                    .map(|name| (NativePath::from_path(Path::new(name)), identity))
                    .collect(),
                is_directory: false,
            };
            assert!(node.to_node().is_err(), "{path}");
        }
    }
}
