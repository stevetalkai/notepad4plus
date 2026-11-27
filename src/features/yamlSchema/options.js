export const DEFAULT_YAML_OPTIONS = Object.freeze({
  codeLens: false,
  completion: true,
  customTags: [],
  enableSchemaRequest: false,
  format: Object.freeze({
    enable: true,
    proseWrap: "preserve",
  }),
  hover: true,
  hoverAnchor: true,
  isKubernetes: false,
  schemas: [],
  validate: true,
  yamlVersion: "1.2",
});

export function createDefaultYAMLOptions() {
  return {
    ...DEFAULT_YAML_OPTIONS,
    customTags: [],
    format: { ...DEFAULT_YAML_OPTIONS.format },
    schemas: [],
  };
}

function sameStrings(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function sameYAMLWorkspaceOptions(applied, next) {
  if (!applied) {
    return false;
  }
  return applied.enableSchemaRequest === next.enableSchemaRequest &&
    applied.isKubernetes === next.isKubernetes &&
    sameStrings(applied.customTags, next.customTags) &&
    applied.schemas.length === next.schemas.length &&
    applied.schemas.every((schema, index) => {
      const other = next.schemas[index];
      // Loading or replacing a schema supplies a new body. Avoid walking it on each tab switch.
      return schema.uri === other.uri && schema.schema === other.schema &&
        sameStrings(schema.fileMatch, other.fileMatch);
    });
}
