import fileTypes, { unknownFileIcon } from './fileTypes'

/**
 * How the files of a data room are shown: which viewer opens each, and what stands for it in a list.
 */

/** Extensions of text the browser is not told is text by the type the server gives it. */
const TEXT_EXTENSIONS = new Set(
  (
    'adoc asc asm bash bat bib c cc cfg clj cmake cmd conf config cpp cs css csv cxx dart diff env ex exs ' +
    'fs go gradle graphql groovy h hpp hs ini ipynb java jl js json jsonl jsx kt kts less lock log lua m ' +
    'make md mdx mjs ml mts nix out patch pem php pl pm properties proto ps1 py r rb reg rs rst sass scala ' +
    'scss sh sol sql srt svelte swift tex tf tcl toml trace ts tsv tsx txt vb vim vtt vue xml xsl yaml yml ' +
    'zig zsh'
  ).split(' ')
)

/** Past this the editor that shows text struggles, and a download serves better. */
const MAX_TEXT_SIZE = 5 * 1024 * 1024

/** A file's extension, lowercase and without the dot, or an empty string. */
export function extensionOf(name) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * What opens a file.
 *
 * @returns {'document'|'image'|'pdf'|'html'|'audio'|'video'|'text'|'other'}
 */
export function viewOf(file) {
  const { mimeType } = file
  if (file.kind === 'document') {
    return 'document'
  }
  if (mimeType === 'text/html') {
    return 'html'
  }
  if (mimeType === 'application/pdf') {
    return 'pdf'
  }
  for (const kind of ['image', 'audio', 'video']) {
    // -> `.ts` is TypeScript here far more often than it is a video stream
    if (mimeType.startsWith(`${kind}/`) && !TEXT_EXTENSIONS.has(extensionOf(file.name))) {
      return kind
    }
  }
  const isText = mimeType.startsWith('text/') || TEXT_EXTENSIONS.has(extensionOf(file.name))
  return isText && file.size <= MAX_TEXT_SIZE ? 'text' : 'other'
}

/** Whether a file is one to read, and so can be what people see first when they enter the room. */
export function canBeStartPage(file) {
  return file.kind === 'document' || viewOf(file) === 'html'
}

export function fileIcon(file) {
  const type = file.kind === 'document' ? 'page' : extensionOf(file.name)
  return fileTypes[type]?.icon ?? unknownFileIcon
}

/**
 * Somebody in the room by name. A guest's is whatever they typed, so it always comes with the label of
 * the link they came in with, which is what a manager wrote.
 */
export function personName(person) {
  return person.label ? `${person.name} (${person.label})` : person.name
}
