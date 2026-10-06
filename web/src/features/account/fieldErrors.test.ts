import { describe, expect, it } from 'vitest';

import { ApiError, NetworkError } from '../../api/errors';
import { ru } from '../../i18n/ru';
import { formErrors } from './fieldErrors';

const t = ru.account;

describe('formErrors', () => {
  it('puts each reason under its field', () => {
    const err = new ApiError(400, 'validation_failed', 'x', { fields: { email: 'taken', password: 'length', venue_name: 'required' } });
    expect(formErrors(err)).toEqual({
      fields: { email: t.fields.taken, password: t.fields.length.password, venue_name: t.fields.required },
      form: null,
    });
  });

  it('says a wrong pair of email and password without telling which part is wrong', () => {
    expect(formErrors(new ApiError(401, 'unauthorized', 'x', null))).toEqual({ fields: {}, form: t.wrongCredentials });
  });

  it('says the server is out of reach', () => {
    expect(formErrors(new NetworkError('Failed to fetch')).form).toBe(ru.profile.offline);
  });

  it('falls back to the code text for a validation error without known fields', () => {
    expect(formErrors(new ApiError(400, 'validation_failed', 'x', { fields: { body: 'bad json' } })).form).toBe(ru.errors.validation_failed);
  });
});
