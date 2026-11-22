import {
  Injectable,
  Optional,
  UnauthorizedException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { UsuariosService } from '../usuarios/usuarios.service';
import { LoginDto } from './dto/login.dto';
import { Usuario } from '../usuarios/usuarios.entity';
import { Guardia } from '../guardias/guardia.entity';

@Injectable()
export class AuthService {
  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly jwtService: JwtService,
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {}

  async validateUser(email: string, password: string): Promise<Usuario> {
    try {
      const user = await this.usuariosService.findByEmail(email);

      if (!user) {
        throw new UnauthorizedException('Credenciales inválidas');
      }

      if (!user.activo) {
        throw new UnauthorizedException('Credenciales inválidas');
      }

      const passwordValid = await bcrypt.compare(password, user.password);
      if (!passwordValid) {
        throw new UnauthorizedException('Credenciales inválidas');
      }

      return user;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new InternalServerErrorException('Error al validar credenciales');
    }
  }

  async login(loginDto: LoginDto) {
    const user = await this.validateUser(loginDto.email, loginDto.password);

    let idGuardia: number | null = null;
    let nombreGuardia: string | null = null;

    try {
      const guardia = await this.usuariosService.findGuardiaByUsuarioId(user.id);
      if (guardia) {
        idGuardia = guardia.id;
        nombreGuardia = guardia.nombre;
      }
    } catch {
      idGuardia = null;
    }

    // Condominio principal del usuario (null para super_admin o si no tiene membresía activa)
    let condominioId: number | null = null;
    try {
      const rows = await this.dataSource?.query(
        `SELECT condominio_id FROM usuario_condominio
          WHERE usuario_id = $1 AND activo = TRUE
          ORDER BY es_principal DESC, id ASC LIMIT 1`,
        [user.id],
      );
      condominioId = rows?.[0]?.condominio_id ?? null;
    } catch {
      condominioId = null;
    }

    const payload = {
      sub: user.id,
      email: user.email,
      rol: user.rol,
      nombre: nombreGuardia || user.nombre,
      id_guardia: idGuardia,
      condominio_id: condominioId,
    };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: process.env.JWT_EXPIRES_IN || '12h',
    });

    return {
      message: 'Inicio de sesión exitoso',
      access_token: accessToken,
      user: {
        id: user.id,
        id_guardia: idGuardia,
        nombre: nombreGuardia || user.nombre,
        email: user.email,
        rol: user.rol,
        condominio_id: condominioId,
      },
    };
  }

  async verifyToken(token: string) {
    try {
      return this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }
  }
}
