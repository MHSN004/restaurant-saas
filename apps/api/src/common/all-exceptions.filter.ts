import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
};

/** Normalises every error into { statusCode, code, message, details? } and never leaks internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong. Please try again.';
    let code: string | undefined;
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const o = body as { message?: unknown; code?: unknown; details?: unknown };
        if (Array.isArray(o.message)) message = o.message.join(', ');
        else if (typeof o.message === 'string') message = o.message;
        if (typeof o.code === 'string') code = o.code;
        details = o.details;
      }
      if (status === 429) message = 'Too many requests. Please wait a moment and try again.';
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = 'A record with these details already exists.';
        code = 'DUPLICATE';
        details = { fields: (exception.meta as { target?: unknown } | undefined)?.target };
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        message = 'This record is still in use and cannot be removed.';
        code = 'IN_USE';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Record not found.';
      } else {
        this.logger.error(`Prisma ${exception.code}: ${exception.message}`);
      }
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json({
      statusCode: status,
      code: code ?? DEFAULT_CODES[status] ?? 'ERROR',
      message,
      ...(details !== undefined ? { details } : {}),
    });
  }
}
