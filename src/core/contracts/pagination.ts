export interface PageQuery<TSort extends string = string> {
  readonly page: number;
  readonly limit: number;
  readonly sortBy: TSort;
  readonly sortOrder: 'asc' | 'desc';
}

export interface Page<T> {
  readonly items: T[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
}
