// Built-in file rules and menu order from main's EditorLanguageCatalog.
const extensions = {
  "bash": "shell",
  "bat": "bat",
  "bicep": "bicep",
  "c": "c",
  "cc": "cpp",
  "cfg": "ini",
  "cjs": "javascript",
  "clj": "clojure",
  "cljc": "clojure",
  "cljs": "clojure",
  "cmd": "bat",
  "conf": "ini",
  "cpp": "cpp",
  "css": "css",
  "cs": "csharp",
  "cshtml": "razor",
  "cxx": "cpp",
  "dart": "dart",
  "editorconfig": "ini",
  "edn": "clojure",
  "env": "ini",
  "ex": "elixir",
  "exs": "elixir",
  "fish": "shell",
  "fs": "fsharp",
  "fsi": "fsharp",
  "fsx": "fsharp",
  "gitignore": "plaintext",
  "gql": "graphql",
  "go": "go",
  "graphql": "graphql",
  "h": "cpp",
  "handlebars": "handlebars",
  "hbs": "handlebars",
  "hcl": "hcl",
  "hh": "cpp",
  "hpp": "cpp",
  "htm": "html",
  "html": "html",
  "hxx": "cpp",
  "ini": "ini",
  "java": "java",
  "jade": "pug",
  "js": "javascript",
  "json": "json",
  "jsonc": "json",
  "json5": "json5",
  "jsx": "javascript",
  "kt": "kotlin",
  "kts": "kotlin",
  "less": "less",
  "liquid": "liquid",
  "lua": "lua",
  "m": "objective-c",
  "markdown": "markdown",
  "md": "markdown",
  "mdx": "mdx",
  "mjs": "javascript",
  "mm": "objective-c",
  "npmrc": "ini",
  "pas": "pascal",
  "php": "php",
  "plist": "xml",
  "pl": "perl",
  "pm": "perl",
  "pp": "pascal",
  "proto": "protobuf",
  "ps1": "powershell",
  "psd1": "powershell",
  "psm1": "powershell",
  "pug": "pug",
  "py": "python",
  "pyw": "python",
  "r": "r",
  "razor": "razor",
  "rb": "ruby",
  "redis": "redis",
  "rs": "rust",
  "scala": "scala",
  "sc": "scala",
  "scss": "scss",
  "sh": "shell",
  "sol": "solidity",
  "sql": "sql",
  "swift": "swift",
  "tf": "hcl",
  "tfvars": "hcl",
  "ts": "typescript",
  "tsx": "typescript",
  "twig": "twig",
  "txt": "plaintext",
  "vb": "vb",
  "xml": "xml",
  "yaml": "yaml",
  "yml": "yaml",
  "zsh": "shell"
};
const filenames = {
  "gnumakefile": "makefile",
  ".babelrc": "json",
  ".bash_profile": "shell",
  ".bashrc": "shell",
  ".editorconfig": "ini",
  ".env": "ini",
  ".eslintrc": "json",
  ".gitignore": "plaintext",
  ".npmrc": "ini",
  ".prettierrc": "json",
  ".zprofile": "shell",
  ".zshrc": "shell",
  "cmakelists.txt": "cmake",
  "dockerfile": "dockerfile",
  "gemfile": "ruby",
  "makefile": "makefile",
  "package.json": "json",
  "vagrantfile": "ruby"
};
export const languageOptions = [
  ["makefile", "Makefile"],
  ["cmake", "CMake"],
  [
    "plaintext",
    "Plain Text"
  ],
  [
    "bat",
    "Batch"
  ],
  [
    "bicep",
    "Bicep"
  ],
  [
    "c",
    "C"
  ],
  [
    "clojure",
    "Clojure"
  ],
  [
    "cpp",
    "C++"
  ],
  [
    "csharp",
    "C#"
  ],
  [
    "css",
    "CSS"
  ],
  [
    "dart",
    "Dart"
  ],
  [
    "dockerfile",
    "Dockerfile"
  ],
  [
    "elixir",
    "Elixir"
  ],
  [
    "fsharp",
    "F#"
  ],
  [
    "go",
    "Go"
  ],
  [
    "graphql",
    "GraphQL"
  ],
  [
    "handlebars",
    "Handlebars"
  ],
  [
    "hcl",
    "HCL / Terraform"
  ],
  [
    "html",
    "HTML"
  ],
  [
    "ini",
    "INI"
  ],
  [
    "java",
    "Java"
  ],
  [
    "javascript",
    "JavaScript"
  ],
  [
    "json",
    "JSON"
  ],
  [
    "json5",
    "JSON5"
  ],
  [
    "kotlin",
    "Kotlin"
  ],
  [
    "less",
    "Less"
  ],
  [
    "liquid",
    "Liquid"
  ],
  [
    "lua",
    "Lua"
  ],
  [
    "markdown",
    "Markdown"
  ],
  [
    "mdx",
    "MDX"
  ],
  [
    "objective-c",
    "Objective-C"
  ],
  [
    "pascal",
    "Pascal"
  ],
  [
    "perl",
    "Perl"
  ],
  [
    "php",
    "PHP"
  ],
  [
    "powershell",
    "PowerShell"
  ],
  [
    "protobuf",
    "Protocol Buffers"
  ],
  [
    "pug",
    "Pug"
  ],
  [
    "python",
    "Python"
  ],
  [
    "r",
    "R"
  ],
  [
    "razor",
    "Razor"
  ],
  [
    "redis",
    "Redis"
  ],
  [
    "ruby",
    "Ruby"
  ],
  [
    "rust",
    "Rust"
  ],
  [
    "scala",
    "Scala"
  ],
  [
    "scss",
    "SCSS"
  ],
  [
    "shell",
    "Shell"
  ],
  [
    "solidity",
    "Solidity"
  ],
  [
    "sql",
    "SQL"
  ],
  [
    "swift",
    "Swift"
  ],
  [
    "twig",
    "Twig"
  ],
  [
    "typescript",
    "TypeScript"
  ],
  [
    "vb",
    "Visual Basic"
  ],
  [
    "xml",
    "XML"
  ],
  [
    "yaml",
    "YAML"
  ]
];

export function languageForName(name = '') {
  const base = name.trim().replaceAll('\\', '/').split('/').pop().toLowerCase();
  if (filenames[base]) return filenames[base];
  const dot = base.lastIndexOf('.');
  if (base.endsWith('.cmake')) return 'cmake';
  if (base.endsWith('.mk')) return 'makefile';
  return dot > 0 ? extensions[base.slice(dot + 1)] ?? 'plaintext' : 'plaintext';
}

export function languageDisplayName(id) {
  return languageOptions.find(([language]) => language === id)?.[1] ?? id;
}

// main calls this language protobuf; Monaco registers the same grammar as proto.
export function monacoLanguageId(id) { return id === 'protobuf' ? 'proto' : id; }
