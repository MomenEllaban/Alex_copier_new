/**
 * A department (or job title) code is an identifier, not a name: latin letters,
 * digits, dash and underscore. An Arabic name in the code column made two rows
 * look identical and broke every export that keys on the code (T8).
 */
export const DEPARTMENT_CODE_PATTERN = /^[A-Za-z0-9_-]+$/;

export function departmentCodeError(code: string): string | null {
  if (!DEPARTMENT_CODE_PATTERN.test(code)) {
    return "كود القسم لازم يكون حروف إنجليزية أو أرقام أو شرطة بس — من غير مسافات ولا حروف عربية. الاسم العربي مكانه خانة «الاسم بالعربي».";
  }
  return null;
}
