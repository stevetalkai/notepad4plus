import { installYAMLWorkerSchemaBridge } from './workerSchemaBridge.js';

installYAMLWorkerSchemaBridge(self, () => import('monaco-yaml/yaml.worker'));
