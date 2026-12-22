import packageJson from '../../package.json';

/** Application version reported by build metadata and the health endpoint. */
export const APP_VERSION: string = packageJson.version;
