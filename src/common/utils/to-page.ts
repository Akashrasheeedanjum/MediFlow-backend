import type { Page } from '../../core/contracts/pagination';
import { Paginated } from '../interceptors/response-envelope.interceptor';

export const toPage = <T, R>(page: Page<T>, map: (item: T) => R): Paginated<R> =>
  new Paginated(page.items.map(map), page.total, page.page, page.limit);
