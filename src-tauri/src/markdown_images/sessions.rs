// One image edit window at a time, as in the original sheet. A session keeps
// the decoded source and the captured document; the renderer only receives an
// opaque id, the display copy and sizes, never a path.
use super::{
    assets, error,
    models::{EditView, InsertResult, PickResult},
    processing::{self, CropRect, TargetSize},
};
use crate::files::FileError;
use image::RgbaImage;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

#[derive(Clone, Debug, PartialEq, Eq)]
struct Stamp(u64, Option<SystemTime>);
impl Stamp {
    fn of(path: &Path) -> Result<Self, FileError> {
        let metadata = std::fs::metadata(path).map_err(assets::io_error)?;
        if !metadata.is_file() {
            return Err(error("markdownImageUnsupported"));
        }
        Ok(Self(metadata.len(), metadata.modified().ok()))
    }
}

enum Source {
    File(PathBuf),
    /// A clipboard image. Its original name is `pasted-<time>.png`.
    Pasted(String),
}

struct Session {
    id: String,
    document_id: String,
    markdown: PathBuf,
    source: Source,
    /// Existing image edited in place, with the state it had when opened.
    replacement: Option<(PathBuf, Stamp)>,
    image: Option<RgbaImage>,
}

#[derive(Default)]
pub(super) struct Sessions(Mutex<Option<Session>>);

pub struct UploadSource {
    pub bytes: Vec<u8>,
    /// The source file, or just the draft name for a pasted image.
    pub path: Option<PathBuf>,
    pub markdown: PathBuf,
}

pub(super) enum Saved {
    Inserted(InsertResult),
    Replaced(String),
}

impl Sessions {
    fn store(&self, session: Session) -> Result<(), FileError> {
        *self
            .0
            .lock()
            .map_err(|_| error("markdownImageUnavailable"))? = Some(session);
        Ok(())
    }

    fn take(&self, id: &str, document_id: &str) -> Result<Session, FileError> {
        let mut current = self
            .0
            .lock()
            .map_err(|_| error("markdownImageUnavailable"))?;
        match current.take() {
            Some(session) if session.id == id && session.document_id == document_id => Ok(session),
            other => {
                *current = other;
                Err(error("markdownImageChanged"))
            }
        }
    }

    fn put_back(&self, session: Session) {
        if let Ok(mut current) = self.0.lock() {
            current.get_or_insert(session);
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Ok(mut current) = self.0.lock() {
            if current.as_ref().is_some_and(|session| session.id == id) {
                *current = None;
            }
        }
    }

    /// A newly chosen file: GIF and images this platform cannot decode are
    /// copied unchanged, like the original fallback; others open the editor.
    pub fn open_file(
        &self,
        document_id: &str,
        markdown: &Path,
        source: &Path,
    ) -> Result<PickResult, FileError> {
        if !assets::is_supported_name(source) {
            return Err(error("markdownImageUnsupported"));
        }
        Stamp::of(source)?;
        let image = if assets::is_gif(source) {
            None
        } else {
            processing::decode(&std::fs::read(source).map_err(assets::io_error)?)
        };
        let session = Session {
            id: uuid::Uuid::new_v4().to_string(),
            document_id: document_id.into(),
            markdown: markdown.into(),
            source: Source::File(source.into()),
            replacement: None,
            image,
        };
        self.publish(session, source_name(source))
    }

    /// An existing local image referenced by the document, edited in place.
    pub fn open_existing(
        &self,
        document_id: &str,
        markdown: &Path,
        image_path: &Path,
    ) -> Result<PickResult, FileError> {
        if !assets::is_supported_name(image_path) {
            return Err(error("markdownImageUnsupported"));
        }
        if assets::is_gif(image_path) {
            return Err(error("markdownImageGifEditUnsupported"));
        }
        let stamp = Stamp::of(image_path)?;
        let image = processing::decode(&std::fs::read(image_path).map_err(assets::io_error)?)
            .ok_or_else(|| error("markdownImageUnsupported"))?;
        let session = Session {
            id: uuid::Uuid::new_v4().to_string(),
            document_id: document_id.into(),
            markdown: markdown.into(),
            source: Source::File(image_path.into()),
            replacement: Some((image_path.into(), stamp)),
            image: Some(image),
        };
        self.publish(session, source_name(image_path))
    }

    pub fn open_pasted(
        &self,
        document_id: &str,
        markdown: &Path,
        image: RgbaImage,
    ) -> Result<PickResult, FileError> {
        let name = format!(
            "pasted-{}.png",
            chrono::Local::now().format("%Y%m%d-%H%M%S")
        );
        let session = Session {
            id: uuid::Uuid::new_v4().to_string(),
            document_id: document_id.into(),
            markdown: markdown.into(),
            source: Source::Pasted(name.clone()),
            replacement: None,
            image: Some(image),
        };
        self.publish(session, name)
    }

    fn publish(&self, session: Session, file_name: String) -> Result<PickResult, FileError> {
        let result = match &session.image {
            None => PickResult::Copy {
                session_id: session.id.clone(),
                file_name,
            },
            Some(image) => {
                let (width, height) = image.dimensions();
                let (default_width, default_height) = processing::a4_fitted(width, height);
                PickResult::Edit(EditView {
                    session_id: session.id.clone(),
                    file_name,
                    original_width: width,
                    original_height: height,
                    default_width,
                    default_height,
                    preview_data_url: processing::preview_data_url(image)?,
                    replacing: session.replacement.is_some(),
                })
            }
        };
        self.store(session)?;
        Ok(result)
    }

    /// The original image of the session (not the edited result), for uploading.
    pub fn upload_source(&self, id: &str, document_id: &str) -> Result<UploadSource, FileError> {
        let current = self
            .0
            .lock()
            .map_err(|_| error("markdownImageUnavailable"))?;
        let session = current
            .as_ref()
            .filter(|session| session.id == id && session.document_id == document_id)
            .ok_or_else(|| error("markdownImageChanged"))?;
        match &session.source {
            Source::File(path) => Ok(UploadSource {
                bytes: std::fs::read(path).map_err(assets::io_error)?,
                path: Some(path.clone()),
                markdown: session.markdown.clone(),
            }),
            Source::Pasted(name) => Ok(UploadSource {
                bytes: processing::encode_png(
                    session
                        .image
                        .as_ref()
                        .ok_or_else(|| error("markdownImageUnavailable"))?,
                )?,
                path: Some(PathBuf::from(name)),
                markdown: session.markdown.clone(),
            }),
        }
    }

    pub fn is_current(&self, id: &str) -> bool {
        self.0
            .lock()
            .is_ok_and(|current| current.as_ref().is_some_and(|session| session.id == id))
    }

    /// Copies a session's original file into the asset folder unchanged.
    pub fn insert_original(
        &self,
        id: &str,
        document_id: &str,
        markdown: &Path,
    ) -> Result<InsertResult, FileError> {
        let session = self.take(id, document_id)?;
        if session.markdown != markdown || session.replacement.is_some() {
            return Err(error("markdownImageChanged"));
        }
        let Source::File(source) = &session.source else {
            return Err(error("markdownImageUnavailable"));
        };
        let directory_name = assets::directory_name(markdown);
        let path = assets::copy_new(&assets::directory(markdown)?, source)?;
        Ok(InsertResult {
            markdown: assets::markdown_reference(&directory_name, &path),
            count: 1,
            asset_directory_name: directory_name,
            width: None,
            height: None,
        })
    }

    pub fn save(
        &self,
        id: &str,
        document_id: &str,
        markdown: &Path,
        quarter_turns: u8,
        crop: Option<CropRect>,
        target: Option<TargetSize>,
    ) -> Result<Saved, FileError> {
        let session = self.take(id, document_id)?;
        if session.markdown != markdown {
            return Err(error("markdownImageChanged"));
        }
        let result = Self::render(&session, quarter_turns, crop, target);
        if result.is_err() {
            // A failed write keeps the window open for another attempt.
            self.put_back(session);
        }
        result
    }

    fn render(
        session: &Session,
        quarter_turns: u8,
        crop: Option<CropRect>,
        target: Option<TargetSize>,
    ) -> Result<Saved, FileError> {
        let image = session
            .image
            .as_ref()
            .ok_or_else(|| error("markdownImageUnsupported"))?;
        let (png, width, height) = processing::render_png(image, quarter_turns, crop, target)?;
        if let Some((path, stamp)) = &session.replacement {
            // The file was read when the window opened. Never overwrite a newer edit.
            if &Stamp::of(path)? != stamp {
                return Err(error("markdownImageChanged"));
            }
            assets::replace(path, &png)?;
            return Ok(Saved::Replaced(source_name(path)));
        }
        let stem = match &session.source {
            Source::File(path) => path
                .file_stem()
                .map(|value| value.to_string_lossy().trim().to_string())
                .unwrap_or_default(),
            Source::Pasted(name) => name.trim_end_matches(".png").to_string(),
        };
        let stem = if stem.is_empty() {
            "image".to_string()
        } else {
            stem
        };
        let directory_name = assets::directory_name(&session.markdown);
        let path = assets::write_new(
            &assets::directory(&session.markdown)?,
            &format!("{stem}-edited.png"),
            &png,
        )?;
        Ok(Saved::Inserted(InsertResult {
            markdown: assets::markdown_reference(&directory_name, &path),
            count: 1,
            asset_directory_name: directory_name,
            width: Some(width),
            height: Some(height),
        }))
    }
}

fn source_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn png(width: u32, height: u32) -> Vec<u8> {
        processing::encode_png(&RgbaImage::from_pixel(width, height, Rgba([9, 8, 7, 255]))).unwrap()
    }

    #[test]
    fn new_images_are_written_as_edited_png_and_gif_is_copied_unchanged() {
        let root = tempfile::tempdir().unwrap();
        let markdown = root.path().join("note.md");
        let source = root.path().join("photo.png");
        std::fs::write(&source, png(1396, 10)).unwrap();
        let sessions = Sessions::default();
        let PickResult::Edit(view) = sessions.open_file("doc", &markdown, &source).unwrap() else {
            panic!("decodable image opens the editor");
        };
        assert_eq!(
            (view.original_width, view.default_width, view.default_height),
            (1396, 698, 5)
        );
        assert_eq!(
            sessions
                .save("other", "doc", &markdown, 0, None, None)
                .err()
                .unwrap()
                .code,
            "markdownImageChanged"
        );
        let Saved::Inserted(result) = sessions
            .save(&view.session_id, "doc", &markdown, 1, None, None)
            .unwrap()
        else {
            panic!("new image is inserted");
        };
        assert_eq!(
            result.markdown,
            "![photo-edited](note.assets/photo-edited.png)"
        );
        assert_eq!((result.width, result.height), (Some(10), Some(1396)));
        let gif = root.path().join("anim.gif");
        std::fs::write(&gif, b"GIF89a").unwrap();
        let PickResult::Copy { session_id, .. } =
            sessions.open_file("doc", &markdown, &gif).unwrap()
        else {
            panic!("GIF keeps its animation");
        };
        let inserted = sessions
            .insert_original(&session_id, "doc", &markdown)
            .unwrap();
        assert_eq!(inserted.markdown, "![anim](note.assets/anim.gif)");
        assert_eq!(
            std::fs::read(root.path().join("note.assets/anim.gif")).unwrap(),
            b"GIF89a"
        );
    }

    #[test]
    fn editing_an_existing_image_replaces_it_only_while_unchanged() {
        let root = tempfile::tempdir().unwrap();
        let markdown = root.path().join("note.md");
        let image = root.path().join("figure.jpg");
        std::fs::write(&image, png(4, 4)).unwrap();
        let sessions = Sessions::default();
        let PickResult::Edit(view) = sessions.open_existing("doc", &markdown, &image).unwrap()
        else {
            panic!("existing image opens the editor");
        };
        assert!(view.replacing);
        let Saved::Replaced(name) = sessions
            .save(
                &view.session_id,
                "doc",
                &markdown,
                0,
                None,
                Some(TargetSize {
                    width: 2,
                    height: 2,
                }),
            )
            .unwrap()
        else {
            panic!("existing image is replaced");
        };
        assert_eq!(name, "figure.jpg");
        assert_eq!(
            processing::decode(&std::fs::read(&image).unwrap())
                .unwrap()
                .dimensions(),
            (2, 2)
        );

        let PickResult::Edit(view) = sessions.open_existing("doc", &markdown, &image).unwrap()
        else {
            panic!();
        };
        std::fs::write(&image, png(5, 5)).unwrap();
        assert_eq!(
            sessions
                .save(&view.session_id, "doc", &markdown, 0, None, None)
                .err()
                .unwrap()
                .code,
            "markdownImageChanged"
        );
        assert_eq!(
            processing::decode(&std::fs::read(&image).unwrap())
                .unwrap()
                .dimensions(),
            (5, 5)
        );
        let gif = root.path().join("a.gif");
        std::fs::write(&gif, b"GIF89a").unwrap();
        assert_eq!(
            sessions
                .open_existing("doc", &markdown, &gif)
                .err()
                .unwrap()
                .code,
            "markdownImageGifEditUnsupported"
        );
    }
}
