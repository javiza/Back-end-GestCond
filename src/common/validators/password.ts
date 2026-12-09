/** Regla de contraseña segura (la misma que al crear usuarios y registrar condominios). */
export const REGLA_PASSWORD =
  /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[\W_]).{8,128}$/;
export const MENSAJE_PASSWORD =
  'La contraseña debe tener al menos 8 caracteres, con mayúscula, minúscula, número y símbolo';
