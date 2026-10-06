import { ApiError, errorText, NetworkError } from '../../api/errors';
import { ru } from '../../i18n/ru';

const t = ru.account;

export type FieldName = keyof typeof t.fields.length;

export type FormErrors = { fields: Partial<Record<FieldName, string>>; form: string | null };

const NAMES = Object.keys(t.fields.length) as FieldName[];

function reasonText(field: FieldName, reason: unknown): string {
  switch (reason) {
    case 'required':
      return t.fields.required;
    case 'taken':
      return t.fields.taken;
    case 'format':
      return t.fields.format;
    case 'length':
      return t.fields.length[field];
    default:
      return errorText('validation_failed');
  }
}

/** Turns a failed register or login into texts under the fields and above the button (tech.md §8 v4). */
export function formErrors(err: unknown): FormErrors {
  if (err instanceof NetworkError) {
    return { fields: {}, form: ru.profile.offline };
  }
  if (!(err instanceof ApiError)) {
    return { fields: {}, form: errorText('internal') };
  }
  if (err.code === 'unauthorized') {
    return { fields: {}, form: t.wrongCredentials };
  }
  if (err.code === 'forbidden') {
    return { fields: {}, form: t.blocked };
  }
  const raw = err.details?.fields;
  if (err.code === 'validation_failed' && typeof raw === 'object' && raw !== null) {
    const fields: FormErrors['fields'] = {};
    for (const name of NAMES) {
      if (name in raw) {
        fields[name] = reasonText(name, (raw as Record<string, unknown>)[name]);
      }
    }
    return { fields, form: Object.keys(fields).length === 0 ? errorText('validation_failed') : null };
  }
  return { fields: {}, form: errorText(err.code) };
}
