import { Injectable, type PipeTransform } from '@nestjs/common';
import { notFound } from '../../core/contracts/domain-error';

/** Malformed ids get the same answer as unknown ids. */
@Injectable()
export class IdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!/^[a-f\d]{24}$/.test(value)) throw notFound('Resource');
    return value;
  }
}
