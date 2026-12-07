import { Body, PipeTransform, Query } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { ZodTypeAny, z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { AppError } from './errors';

export class ZodPipe<T extends ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Request validation failed',
        r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return r.data;
  }
}

/** Validates the request body with Zod and documents the schema in OpenAPI. */
export function ZBody<T extends ZodTypeAny>(schema: T): ParameterDecorator {
  return (target, key, index) => {
    Body(new ZodPipe(schema))(target, key, index);
    const desc = Object.getOwnPropertyDescriptor(target, key as string | symbol);
    if (desc)
      ApiBody({
        schema: zodToJsonSchema(schema as any, { target: 'openApi3', $refStrategy: 'none' }) as any,
      })(target, key as string, desc);
  };
}

export function ZQuery<T extends ZodTypeAny>(schema: T): ParameterDecorator {
  return (target, key, index) => {
    Query(new ZodPipe(schema))(target, key, index);
    const desc = Object.getOwnPropertyDescriptor(target, key as string | symbol);
    const json = zodToJsonSchema(schema as any, { target: 'openApi3', $refStrategy: 'none' }) as any;
    if (desc && json.properties) {
      for (const [name, s] of Object.entries<any>(json.properties))
        ApiQuery({ name, required: (json.required ?? []).includes(name), schema: s })(
          target,
          key as string,
          desc,
        );
    }
  };
}

export const parseOrThrow = <T extends ZodTypeAny>(schema: T, v: unknown): z.infer<T> =>
  new ZodPipe(schema).transform(v);
