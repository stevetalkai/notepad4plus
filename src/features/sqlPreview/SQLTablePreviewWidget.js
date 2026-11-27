// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/sqlPreview/SQLTablePreviewWidget.js.
const MAX_COLUMNS = 8;
const MAX_ROWS = 3;

export class SQLTablePreviewWidget {
  constructor({ monaco, editor, strings }) {
    this.monaco = monaco;
    this.editor = editor;
    this.strings = strings;
    this.position = null;
    this.node = document.createElement("section");
    this.node.className = "sql-table-preview-widget";
    this.node.setAttribute("role", "dialog");
    this.node.setAttribute("aria-label", "SQL table preview");
    this.node.addEventListener("mouseenter", () => this.onPointerEnter?.());
    this.node.addEventListener("mouseleave", () => this.onPointerLeave?.());
  }

  getId() {
    return "notepad.sql-table-preview";
  }

  getDomNode() {
    return this.node;
  }

  getPosition() {
    if (!this.position) return null;
    return {
      position: this.position,
      preference: [
        this.monaco.editor.ContentWidgetPositionPreference.BELOW,
        this.monaco.editor.ContentWidgetPositionPreference.ABOVE,
      ],
    };
  }

  show(preview, model) {
    this.render(preview);
    this.position = model.getPositionAt(preview.tableRange.end);
    this.node.classList.add("is-visible");
    this.editor.layoutContentWidget(this);
  }

  hide() {
    if (!this.position) return;
    this.position = null;
    this.node.classList.remove("is-visible");
    this.editor.layoutContentWidget(this);
  }

  dispose() {
    this.hide();
    this.node.remove();
  }

  render(preview) {
    // 根节点带上 kind，配色由一组 CSS 变量统一驱动（show() 随后才加 is-visible）
    this.node.className = `sql-table-preview-widget kind-${preview.kind}`;
    this.node.replaceChildren();
    const strings = this.strings();
    this.node.append(
      header(preview, strings),
      preview.kind === "create"
        ? createTableStructure(preview, strings)
        : dataChangeTable(preview, strings),
      footer(strings)
    );
  }
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const KIND_ICON_PATHS = {
  create: [
    "M8 5.6c2.9 0 5.25-.92 5.25-2.05S10.9 1.5 8 1.5 2.75 2.42 2.75 3.55 5.1 5.6 8 5.6Z",
    "M13.25 8c0 1.13-2.35 2.05-5.25 2.05S2.75 9.13 2.75 8",
    "M2.75 3.55v8.9c0 1.13 2.35 2.05 5.25 2.05s5.25-.92 5.25-2.05v-8.9",
  ],
  insert: ["M8 2.5v10", "M4 8.5 8 12.5l4-4"],
  update: [
    "M10.9 2.85a1.63 1.63 0 0 1 2.3 2.3l-7.2 7.2-3.05.75.75-3.05Z",
    "M9.4 4.35l2.3 2.3",
  ],
  delete: [
    "M2.6 4.4h10.8",
    "M5.9 4.4V3.1a1 1 0 0 1 1-1h2.2a1 1 0 0 1 1 1v1.3",
    "M12.1 4.4l-.58 8.15a1 1 0 0 1-1 .93H5.48a1 1 0 0 1-1-.93L3.9 4.4",
  ],
};

function kindIcon(kind) {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  (KIND_ICON_PATHS[kind] || KIND_ICON_PATHS.create).forEach(definition => {
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", definition);
    svg.append(path);
  });
  return svg;
}

function header(preview, strings) {
  const element = document.createElement("header");
  element.className = `sql-table-preview-header kind-${preview.kind}`;

  const iconWell = document.createElement("span");
  iconWell.className = "sql-table-preview-icon";
  iconWell.setAttribute("aria-hidden", "true");
  iconWell.append(kindIcon(preview.kind));

  const titles = document.createElement("div");
  titles.className = "sql-table-preview-titles";
  const tableName = document.createElement("strong");
  tableName.textContent = preview.tableName;
  tableName.title = preview.tableName;
  const action = document.createElement("span");
  action.textContent = strings[preview.kind];
  titles.append(tableName, action);

  const badge = document.createElement("span");
  badge.className = `sql-table-preview-kind kind-${preview.kind}`;
  badge.textContent = preview.kind.toUpperCase();
  element.append(iconWell, titles, badge);
  return element;
}

function createTableStructure(preview, strings) {
  const wrapper = document.createElement("div");
  wrapper.className = "sql-table-preview-body";
  const table = document.createElement("table");
  table.className = "sql-table-preview-schema";
  table.append(tableHead([strings.field, strings.type, strings.constraints]));
  const body = document.createElement("tbody");
  const visibleColumns = preview.columns.slice(0, MAX_COLUMNS);
  visibleColumns.forEach(column => {
    const row = document.createElement("tr");
    const nameCell = textCell(column.name, "sql-table-preview-field");
    if (column.constraints.includes("PK")) {
      const key = document.createElement("span");
      key.className = "sql-table-preview-key";
      key.textContent = "◆";
      key.title = "Primary key";
      nameCell.prepend(key);
    }
    row.append(
      nameCell,
      textCell(column.type || "—", "sql-table-preview-type"),
      constraintCell(column.constraints)
    );
    body.append(row);
  });
  table.append(body);
  wrapper.append(table);
  if (preview.columns.length > MAX_COLUMNS) {
    wrapper.append(moreLabel(strings.moreColumns(preview.columns.length - MAX_COLUMNS)));
  }
  return wrapper;
}

function dataChangeTable(preview, strings) {
  const wrapper = document.createElement("div");
  wrapper.className = "sql-table-preview-body";
  const columns = preview.columns.slice(0, MAX_COLUMNS);

  if (!columns.length) {
    const message = document.createElement("p");
    message.className = "sql-table-preview-message";
    message.textContent = strings.noSchema;
    wrapper.append(message);
  } else {
    const table = document.createElement("table");
    table.className = `sql-table-preview-data kind-${preview.kind}`;
    table.append(tableHead(columns.map(column => column.name)));
    const body = document.createElement("tbody");
    if (preview.kind === "insert") renderInsertRows(body, preview, columns, strings);
    if (preview.kind === "update") renderUpdateRow(body, preview, columns, strings);
    if (preview.kind === "delete") renderDeleteRow(body, columns, strings);
    table.append(body);
    wrapper.append(table);
  }

  if (preview.columns.length > MAX_COLUMNS) {
    wrapper.append(moreLabel(strings.moreColumns(preview.columns.length - MAX_COLUMNS)));
  }
  if (preview.kind === "insert" && preview.rows.length > MAX_ROWS) {
    wrapper.append(moreLabel(strings.moreRows(preview.rows.length - MAX_ROWS)));
  }
  if (preview.kind === "update" || preview.kind === "delete") {
    wrapper.append(conditionBar(preview, strings));
  }
  return wrapper;
}

function renderInsertRows(body, preview, columns, strings) {
  preview.rows.slice(0, MAX_ROWS).forEach((values, rowIndex) => {
    const row = document.createElement("tr");
    row.className = "sql-table-preview-inserted-row";
    columns.forEach((_, columnIndex) => {
      const cell = textCell(values[columnIndex] || "NULL");
      if (columnIndex === 0) {
        cell.prepend(changeMarker(rowIndex === 0 ? strings.inserted : `+${rowIndex + 1}`));
      }
      row.append(cell);
    });
    body.append(row);
  });
}

function renderUpdateRow(body, preview, columns, strings) {
  const assignments = new Map(
    preview.assignments.map(item => [normalizeIdentifier(item.column), item.value])
  );
  const row = document.createElement("tr");
  row.className = "sql-table-preview-updated-row";
  columns.forEach(column => {
    const value = assignments.get(normalizeIdentifier(column.name));
    const cell = value
      ? updateValueCell(value, strings)
      : textCell(strings.unchanged, "is-unchanged");
    row.append(cell);
  });
  body.append(row);
}

function updateValueCell(value, strings) {
  const cell = document.createElement("td");
  cell.className = "is-updated";
  // 列宽有限，且不连数据库时旧值恒为“未知”，展示上只保留新值，完整说明放进 tooltip
  cell.title = `${strings.previousUnknown} → ${value}`;
  const arrow = document.createElement("span");
  arrow.className = "sql-table-preview-value-arrow";
  arrow.textContent = "→";
  arrow.setAttribute("aria-hidden", "true");
  const next = document.createElement("span");
  next.className = "sql-table-preview-next-value";
  next.textContent = value;
  cell.append(arrow, next);
  return cell;
}

function renderDeleteRow(body, columns, strings) {
  const row = document.createElement("tr");
  row.className = "sql-table-preview-deleted-row";
  columns.forEach((_, columnIndex) => {
    const cell = textCell(strings.unknown);
    if (columnIndex === 0) cell.prepend(changeMarker(strings.deleted));
    row.append(cell);
  });
  body.append(row);
}

function changeMarker(value) {
  const marker = document.createElement("span");
  marker.className = "sql-table-preview-change-marker";
  marker.textContent = value;
  return marker;
}

function tableHead(labels) {
  const head = document.createElement("thead");
  const row = document.createElement("tr");
  labels.forEach(label => {
    const cell = document.createElement("th");
    cell.textContent = label;
    row.append(cell);
  });
  head.append(row);
  return head;
}

function constraintCell(constraints) {
  const cell = document.createElement("td");
  cell.className = "sql-table-preview-constraints";
  if (!constraints.length) {
    cell.textContent = "—";
    return cell;
  }
  constraints.forEach(value => {
    const badge = document.createElement("span");
    badge.textContent = value;
    cell.append(badge);
  });
  return cell;
}

function textCell(value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = value;
  if (className) cell.className = className;
  cell.title = value;
  return cell;
}

function conditionBar(preview, strings) {
  const bar = document.createElement("div");
  bar.className = `sql-table-preview-condition${preview.dangerous ? " is-dangerous" : ""}`;
  const label = document.createElement("strong");
  label.textContent = preview.dangerous ? "!" : `${strings.condition}:`;
  const value = document.createElement("code");
  value.textContent = preview.dangerous ? strings.allRows : preview.condition;
  bar.append(label, value);
  return bar;
}

function footer(strings) {
  const element = document.createElement("footer");
  const dot = document.createElement("span");
  dot.setAttribute("aria-hidden", "true");
  element.append(dot, document.createTextNode(strings.symbolicNote));
  return element;
}

function moreLabel(value) {
  const label = document.createElement("div");
  label.className = "sql-table-preview-more";
  label.textContent = value;
  return label;
}

function normalizeIdentifier(value) {
  return String(value || "")
    .split(".")
    .at(-1)
    .replace(/^[`"\[]|[`"\]]$/gu, "")
    .toLocaleLowerCase();
}
