import { Env, loadEnv } from '@audit/config';

export const ENV = Symbol('ENV');
let cached: Env | null = null;
export const getEnv = (): Env => (cached ??= loadEnv());
export const resetEnvCache = () => {
  cached = null;
};
export const envProvider = { provide: ENV, useFactory: getEnv };
