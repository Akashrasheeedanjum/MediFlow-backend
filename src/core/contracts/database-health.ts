export abstract class DatabaseHealth {
  abstract isHealthy(): Promise<boolean>;
}
