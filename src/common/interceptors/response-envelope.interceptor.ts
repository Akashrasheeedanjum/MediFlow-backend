import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import type { AppRequest } from '../types/authenticated-request';

export class Paginated<T> {
  constructor(
    readonly items: T[],
    readonly total: number,
    readonly page: number,
    readonly limit: number,
  ) {}
}

@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const requestId = context.switchToHttp().getRequest<AppRequest>().id;
    return next.handle().pipe(
      map((value: unknown) => {
        const meta = { requestId, timestamp: new Date().toISOString() };
        if (!(value instanceof Paginated)) return { success: true, data: value ?? null, meta };
        const { items, total, page, limit } = value;
        const pagination = { page, limit, total, totalPages: Math.ceil(total / limit) };
        return { success: true, data: items as unknown[], meta: { ...meta, pagination } };
      }),
    );
  }
}
