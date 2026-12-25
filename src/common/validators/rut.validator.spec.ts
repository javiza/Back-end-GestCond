import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { rutTieneDvCorrecto } from './rut.validator';
import { AutorizacionVerbalDto } from '../../modules/acceso/dto/acceso.dto';
import { CreateRegistroIngresoDto } from '../../modules/registros-ingreso/dto/create-registro_ingreso.dto';
import { ActualizarAcompananteDto } from '../../modules/autorizacion_qr/dto/acompanante.dto';

const verbal = (rut: unknown) =>
  plainToInstance(AutorizacionVerbalDto, {
    tipo_visita: 'visita',
    lugar_destino: 'Casa 12',
    autorizado_por: 'Juan Pérez',
    rut,
  });
const erroresDeRut = (o: object) =>
  validateSync(o).filter((e) => e.property === 'rut');

describe('RUT con dígito verificador', () => {
  it('módulo 11', () => {
    expect(rutTieneDvCorrecto('23660069-6')).toBe(true);
    expect(rutTieneDvCorrecto('12345678-5')).toBe(true);
    expect(rutTieneDvCorrecto('12345678-9')).toBe(false);
    expect(rutTieneDvCorrecto('1234')).toBe(false);
    expect(rutTieneDvCorrecto(undefined)).toBe(false);
  });

  it('acepta el RUT que escribe el guardia con puntos (autocompletado) y lo deja sin puntos', () => {
    const dto = verbal('23.660.069-6');
    expect(erroresDeRut(dto)).toHaveLength(0);
    expect(dto.rut).toBe('23660069-6');
  });

  it('acepta sin puntos ni guion y K en minúscula', () => {
    expect(erroresDeRut(verbal('236600696'))).toHaveLength(0);
    expect(erroresDeRut(verbal('14.000.006-k'))).toHaveLength(0);
    expect(verbal('14.000.006-k').rut).toBe('14000006-K');
  });

  it('rechaza un dígito verificador incorrecto, aunque el formato sea válido', () => {
    expect(erroresDeRut(verbal('23.660.069-5'))).toHaveLength(1);
    expect(erroresDeRut(verbal('12345678-9'))).toHaveLength(1);
  });

  it('rechaza basura', () => {
    expect(erroresDeRut(verbal('abc'))).toHaveLength(1);
    expect(erroresDeRut(verbal('1234'))).toHaveLength(1);
  });

  it('el RUT sigue siendo opcional', () => {
    expect(erroresDeRut(verbal(undefined))).toHaveLength(0);
  });

  it('registro de ingreso normal valida igual', () => {
    const base = {
      tipo_visita: 'visita',
      lugar_destino: 'Casa 1',
      autorizado_por: 'Ana',
    };
    expect(
      erroresDeRut(
        plainToInstance(CreateRegistroIngresoDto, {
          ...base,
          rut: '23.660.069-6',
        }),
      ),
    ).toHaveLength(0);
    expect(
      erroresDeRut(
        plainToInstance(CreateRegistroIngresoDto, {
          ...base,
          rut: '23.660.069-0',
        }),
      ),
    ).toHaveLength(1);
  });

  it('campos donde "" significa "sin RUT" siguen aceptando vacío', () => {
    expect(
      erroresDeRut(plainToInstance(ActualizarAcompananteDto, { rut: '' })),
    ).toHaveLength(0);
    expect(
      erroresDeRut(
        plainToInstance(ActualizarAcompananteDto, { rut: '12.345.678-5' }),
      ),
    ).toHaveLength(0);
    expect(
      erroresDeRut(
        plainToInstance(ActualizarAcompananteDto, { rut: '12345678-9' }),
      ),
    ).toHaveLength(1);
  });
});
