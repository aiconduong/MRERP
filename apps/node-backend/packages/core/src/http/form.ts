// Django QueryDict semantics for form/multipart request data.
/**
 * Form and multipart bodies are a Django QueryDict: data[key] is the LAST value (QueryDict.get / __getitem__), every
 * value per key stays reachable with formList(data, key) (QueryDict.getlist), which ListField uses.
 */
export const FORM_LISTS = Symbol.for('mrerp.formLists')
export function setFormLists(data: any, lists: Record<string, string[]>) {
  Object.defineProperty(data, FORM_LISTS, { value: lists, enumerable: false })
}
/** QueryDict.getlist(key) for form/multipart request data; undefined when the body was not form data (e.g. JSON). */
export function formList(data: any, key: string): string[] | undefined {
  const lists = data != null && typeof data === 'object' ? data[FORM_LISTS] : undefined
  return lists ? (lists[key] ?? []) : undefined
}
