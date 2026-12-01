import type { AppConfig } from '../../config/namespaces/app.config';

/** For example "api/v1". A future version can be mounted next to it. */
export const apiBasePath = (config: AppConfig) => `${config.apiPrefix}/${config.apiVersion}`;
