/**
 * Which file names are development guidelines: one list for the core's lock and the mod's (T-291), used only while the
 * setting that says which file they are cannot be read, and never was. No Node here: the mod runs it too.
 */

/** What is always held, whatever kind of file it is. */
const GUIDELINES = /guideline|準則|准则|守則|守则/i

/** What also names code or settings (rules.json, standard.ts, policy.py): held only as a document. */
const RULES = /principle|convention|standard|(?:^|[^a-z])rules?(?![a-z])|polic(?:y|ies)|規範|规范|規則|规则|原則|原则/i

const TEXT = /\.(?:mdx?|markdown|txt|rst|adoc)$/i

/** Any other document, or a name with no extension (RULES). Not a web page: privacy-policy.html and house-rules.html are pages people edit every day. */
const OTHER_DOCUMENT = /\.(?:mdc|org|rtf|docx?|pdf)$|^[^.]+$/i

const lastOf = (path: string) => path.trim().split(/[\\/]/).at(-1) ?? ''

/** Whether the file's own name, not its folder's, says that it is guidelines. */
export function namesGuidelines(path: string): boolean {
  const name = lastOf(path)

  return GUIDELINES.test(name) || ((TEXT.test(name) || OTHER_DOCUMENT.test(name)) && RULES.test(name))
}

/** Whether a text document stands in a folder whose path says so (docs/standards/git.md). */
export const isInGuidelinesFolder = (path: string) => TEXT.test(path.trim()) && (GUIDELINES.test(path) || RULES.test(path))
