import { t } from '../../i18n/zh-Hans.js';
import { jsonExplorerLocalization } from '../jsonExplorer/jsonExplorerLocalization.js';

// 来源：固定 main WebApp/src/yaml/explorerLocalization.js 的 YAML 专用标签。
export function yamlExplorerLocalization() {
  const shared = jsonExplorerLocalization();
  return { ...shared, title: t('app.yaml_structure'), searchTitle: t('app.yaml_search'),
    largeBody: t('app.yaml_large_body'), copyJSONPath: t('app.yaml_copy_path'),
    document: t('app.yaml_document'), documentOption: (index, count) => t('app.yaml_document_option', { index, count }),
    comments: t('app.yaml_comments'), tag: t('app.yaml_tag'), anchor: t('app.yaml_anchor'), alias: t('app.yaml_alias'),
    typeNames: { ...shared.typeNames, alias: t('app.yaml_alias_type') } };
}
