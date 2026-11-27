export function markdownPreviewCommands(native) {
  return {
    prepareMarkdownPreviewAssets: request => native('prepare_markdown_preview_assets', { request }),
    authorizeMarkdownPreviewDirectory: request => native('authorize_markdown_preview_directory', { request }),
    releaseMarkdownPreviewAssets: request => native('release_markdown_preview_assets', { request }),
    checkMarkdownLocalResources: request => native('check_markdown_local_resources', { request }),
    copyMarkdownPreviewImage: request => native('copy_markdown_preview_image', { request }),
    revealMarkdownPreviewImage: request => native('reveal_markdown_preview_image', { request }),
    openMarkdownExternalURL: ({ url }) => native('open_markdown_external_url', { url }),
  };
}
