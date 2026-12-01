const DEFAULT_PORT = 4000;

export const appConfig = {
  port: Number(process.env.PORT ?? DEFAULT_PORT),
} as const;
