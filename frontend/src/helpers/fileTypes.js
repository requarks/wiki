// -> The icon of a file whose extension has no entry below
export const unknownFileIcon = 'img:/_assets/icons/color-file.svg'

const fileTypes = {
  '7z': {
    icon: 'img:/_assets/icons/color-7zip.svg'
  },
  aac: {
    icon: 'img:/_assets/icons/color-aac.svg'
  },
  ai: {
    icon: 'img:/_assets/icons/color-ai.svg'
  },
  aif: {
    icon: 'img:/_assets/icons/color-audio-file.svg'
  },
  apk: {
    icon: 'img:/_assets/icons/color-apk.svg'
  },
  avi: {
    icon: 'img:/_assets/icons/color-avi.svg'
  },
  // -> Not a file extension, like `blog`: a base, whose content is its tables
  base: {
    icon: 'img:/_assets/icons/color-table.svg'
  },
  bin: {
    icon: 'img:/_assets/icons/color-binary-file.svg'
  },
  // -> Not a file extension, like `folder`, `page` and `redirect`: the type of a page whose content
  //    is the posts filed under it
  blog: {
    icon: 'img:/_assets/icons/color-blog.svg'
  },
  bz2: {
    icon: 'img:/_assets/icons/color-archive.svg'
  },
  // -> Not a file extension either, like `blog`: a feedback board's front page, whose content is
  //    the ideas filed under it
  feedback: {
    icon: 'img:/_assets/icons/fluent-idea.svg'
  },
  // -> Not an editor either: an idea on a feedback board, i.e. a page directly in its folder, which the
  //    tree listing flags as `isFeedbackIdea` regardless of what editor wrote it
  feedbackIdea: {
    icon: 'img:/_assets/icons/color-concept.svg'
  },
  css: {
    icon: 'img:/_assets/icons/color-css-filetype.svg'
  },
  csv: {
    icon: 'img:/_assets/icons/color-csv.svg'
  },
  dat: {
    icon: 'img:/_assets/icons/color-binary-file.svg'
  },
  dmg: {
    icon: 'img:/_assets/icons/color-dmg.svg'
  },
  doc: {
    icon: 'img:/_assets/icons/color-word.svg'
  },
  docx: {
    icon: 'img:/_assets/icons/color-word.svg'
  },
  eps: {
    icon: 'img:/_assets/icons/color-image-file.svg'
  },
  // -> Not a file extension, like `blog`: the type of a page drawn in the Excalidraw editor
  excalidraw: {
    icon: 'img:/_assets/icons/color-business-report.svg'
  },
  exe: {
    icon: 'img:/_assets/icons/color-exe.svg'
  },
  flac: {
    icon: 'img:/_assets/icons/color-audio-file.svg'
  },
  folder: {
    icon: 'img:/_assets/icons/fluent-folder.svg'
  },
  gif: {
    icon: 'img:/_assets/icons/color-gif.svg',
    imageEdit: true
  },
  gz: {
    icon: 'img:/_assets/icons/color-archive.svg'
  },
  heic: {
    icon: 'img:/_assets/icons/color-image-file.svg'
  },
  htm: {
    icon: 'img:/_assets/icons/color-html.svg'
  },
  html: {
    icon: 'img:/_assets/icons/color-html.svg'
  },
  ico: {
    icon: 'img:/_assets/icons/color-image-file.svg'
  },
  ics: {
    icon: 'img:/_assets/icons/color-schedule.svg'
  },
  iso: {
    icon: 'img:/_assets/icons/color-cd.svg'
  },
  jpg: {
    icon: 'img:/_assets/icons/color-jpg.svg',
    imageEdit: true
  },
  jpeg: {
    icon: 'img:/_assets/icons/color-jpg.svg',
    imageEdit: true
  },
  json: {
    icon: 'img:/_assets/icons/color-json.svg'
  },
  m4a: {
    icon: 'img:/_assets/icons/color-audio-file.svg'
  },
  mid: {
    icon: 'img:/_assets/icons/color-audio-file.svg'
  },
  mov: {
    icon: 'img:/_assets/icons/color-mov.svg'
  },
  mp3: {
    icon: 'img:/_assets/icons/color-mp3.svg'
  },
  mp4: {
    icon: 'img:/_assets/icons/color-mpg.svg'
  },
  mpg: {
    icon: 'img:/_assets/icons/color-mpg.svg'
  },
  mpeg: {
    icon: 'img:/_assets/icons/color-mpg.svg'
  },
  ogg: {
    icon: 'img:/_assets/icons/color-ogg.svg'
  },
  otf: {
    icon: 'img:/_assets/icons/color-otf.svg'
  },
  page: {
    icon: 'img:/_assets/icons/color-document.svg'
  },
  pdf: {
    icon: 'img:/_assets/icons/color-pdf.svg'
  },
  png: {
    icon: 'img:/_assets/icons/color-png.svg',
    imageEdit: true
  },
  ppt: {
    icon: 'img:/_assets/icons/color-ppt.svg'
  },
  pptx: {
    icon: 'img:/_assets/icons/color-ppt.svg'
  },
  psd: {
    icon: 'img:/_assets/icons/color-psd.svg'
  },
  rar: {
    icon: 'img:/_assets/icons/color-rar.svg'
  },
  // -> Not a file extension, like `folder` and `page`: the type of a page that redirects instead of
  //    holding content of its own
  redirect: {
    icon: 'img:/_assets/icons/color-send-file.svg'
  },
  svg: {
    icon: 'img:/_assets/icons/color-image-file.svg'
  },
  tar: {
    icon: 'img:/_assets/icons/color-tar.svg'
  },
  tgz: {
    icon: 'img:/_assets/icons/color-archive.svg'
  },
  tif: {
    icon: 'img:/_assets/icons/color-tif.svg'
  },
  ttf: {
    icon: 'img:/_assets/icons/color-ttf.svg'
  },
  txt: {
    icon: 'img:/_assets/icons/color-txt.svg'
  },
  wav: {
    icon: 'img:/_assets/icons/color-wav.svg'
  },
  webp: {
    icon: 'img:/_assets/icons/color-image-file.svg',
    imageEdit: true
  },
  wma: {
    icon: 'img:/_assets/icons/color-audio-file.svg'
  },
  wmv: {
    icon: 'img:/_assets/icons/color-video-file.svg'
  },
  woff: {
    icon: 'img:/_assets/icons/color-woff.svg'
  },
  woff2: {
    icon: 'img:/_assets/icons/color-woff.svg'
  },
  xls: {
    icon: 'img:/_assets/icons/color-xls.svg'
  },
  xlsx: {
    icon: 'img:/_assets/icons/color-xls.svg'
  },
  xml: {
    icon: 'img:/_assets/icons/color-xml-file.svg'
  },
  xz: {
    icon: 'img:/_assets/icons/color-archive.svg'
  },
  zip: {
    icon: 'img:/_assets/icons/color-zip.svg'
  }
}

export default fileTypes

/**
 * What kind of page a row is, for its icon and its type label: the editor's, except for an idea on a
 * feedback board, which reads as an idea rather than as the markdown page it is written as.
 */
export function pageKind(editor, isFeedbackIdea) {
  return isFeedbackIdea ? 'feedbackIdea' : editor
}

/**
 * The icon of a page in a listing, by its kind. An editor shares a namespace with the file extensions
 * above on purpose, and one with no icon of its own falls back to the ordinary page.
 */
export function pageTypeIcon(editor, isFeedbackIdea) {
  return fileTypes[pageKind(editor, isFeedbackIdea)]?.icon ?? fileTypes.page.icon
}
