import { ConfigService } from '@nestjs/config';

/**
 * Configuracion comun de los clientes SNS y SQS.
 *
 * - En local, AWS_ENDPOINT_URL apunta a LocalStack (http://localhost:4566) y
 *   las credenciales pueden ser cualquier cosa (test/test).
 * - En EC2 (Learner Lab) AWS_ENDPOINT_URL va vacio y las credenciales salen
 *   solas del LabInstanceProfile: no se ponen llaves en el entorno.
 */
export function configAws(config: ConfigService): {
  region: string;
  endpoint?: string;
} {
  const endpoint = config.get<string>('AWS_ENDPOINT_URL');
  return {
    region: config.get<string>('AWS_REGION', 'us-east-1'),
    ...(endpoint ? { endpoint } : {}),
  };
}
