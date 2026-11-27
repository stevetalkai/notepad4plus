// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/typeBadge.js。
// 除本来源说明外，保留原模块内容。

const STRUCTURED_TYPE_BADGES = Object.freeze({
  object: Object.freeze({ label: "对象", tokens: Object.freeze(["{ }"]) }),
  array: Object.freeze({ label: "数组", tokens: Object.freeze(["[ ]"]) }),
  string: Object.freeze({ label: "字符串", tokens: Object.freeze(["abc"]) }),
  number: Object.freeze({ label: "数字", tokens: Object.freeze(["123"]) }),
  boolean: Object.freeze({ label: "布尔值", tokens: Object.freeze(["0", "1"]) }),
  null: Object.freeze({ label: "空值", tokens: Object.freeze(["∅"]) }),
  alias: Object.freeze({ label: "YAML 别名", tokens: Object.freeze(["*"]) }),
});

export function structuredTypeBadgePresentation(type, value) {
  const presentation = STRUCTURED_TYPE_BADGES[type]
    || Object.freeze({ label: "未知类型", tokens: Object.freeze(["?"]) });
  return {
    label: presentation.label,
    tokens: [...presentation.tokens],
    activeToken: type === "boolean"
      ? value === true
        ? "1"
        : value === false
          ? "0"
          : null
      : null,
  };
}
