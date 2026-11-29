import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';

export class ZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const flat = result.error.flatten();
      const first =
        flat.formErrors[0] ??
        Object.entries(flat.fieldErrors)
          .map(([field, msgs]) => `${field}: ${(msgs as string[] | undefined)?.[0] ?? 'invalid'}`)
          .at(0) ??
        'Validation failed';
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: first,
        details: flat,
      });
    }
    return result.data;
  }
}
