export function markdownImageCommands(native) {
  return {
    pickMarkdownImage: request => native('pick_markdown_image', { request }),
    openMarkdownImageEdit: request => native('open_markdown_image_edit', { request }),
    readMarkdownClipboardImage: request => native('read_markdown_clipboard_image', { request }),
    insertMarkdownImageOriginal: request => native('insert_markdown_image_original', { request }),
    saveMarkdownImageEdit: request => native('save_markdown_image_edit', { request }),
    cancelMarkdownImageEdit: request => native('cancel_markdown_image_edit', { request }),
    insertDroppedMarkdownImages: request => native('insert_dropped_markdown_images', { request }),
    openDroppedFiles: request => native('open_dropped_files', { request }),
    findMarkdownHostedSource: request => native('find_markdown_hosted_source', { request }),
  };
}
