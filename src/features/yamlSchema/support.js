// Source: main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0 WebApp/src/yaml/support.js
import { configureMonacoYaml } from "monaco-yaml";

import { createYAMLMonacoFacade } from "./monacoFacade.js";
import { createDefaultYAMLOptions } from "./options.js";

export function configureYAMLSupport(monaco) {
  return configureMonacoYaml(
    createYAMLMonacoFacade(monaco),
    createDefaultYAMLOptions()
  );
}
