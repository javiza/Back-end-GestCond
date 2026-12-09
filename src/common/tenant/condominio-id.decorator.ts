import {
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';

/**
 * Devuelve el condominio_id del usuario autenticado (viene del JWT).
 * Si el usuario no pertenece a ningún condominio (p. ej. super_admin), responde 403
 * en vez de dejar pasar la consulta sin filtro.
 */
export const CondominioId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): number => {
    const user = ctx.switchToHttp().getRequest().user;
    const id = Number(user?.condominio_id);
    if (!id) {
      throw new ForbiddenException(
        'Tu usuario no pertenece a ningún condominio activo.',
      );
    }
    return id;
  },
);
