/**
 * ESLint plugin: finds root-relative URLs that Next does not prefix with the base path.
 *
 * `<Link>`, `useRouter()`, `redirect()` and `next/image` add the base path on their own. A URL
 * written by hand does not, with this package or with a build-time `basePath`: `fetch("/api")`,
 * `<a href="/x">`, `<img src="/logo.png">`, `location.href = "/login"`, a `Location` header.
 * The rule reports those and fixes them by wrapping the string in `withBasePath(...)`.
 *
 * Nothing here runs in the app. It only reads the source, so it has no runtime cost.
 */
import type { ESLint, Linter, Rule } from "eslint";
import type * as ESTree from "estree";

const PLUGIN_NAME = "next-runtime-basepath";
const RULE_NAME = "require-base-path";

interface Options {
  /** Paths that are not part of the app, e.g. another service on the same host: `["/oauth2"]`. */
  ignore?: string[];
  /** The helper to wrap with. Default `withBasePath`. */
  helper?: string;
  /** Where the helper is imported from when the file has no binding for it. Default `next-runtime-basepath`. */
  importSource?: string;
}

/** Attributes of plain HTML elements that take a URL. Components (`<Link>`, `<Image>`) are left alone. */
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formAction", "poster", "data", "srcSet"]);
/** Attributes whose value is a list, so a fix would have to rewrite each entry: report only. */
const LIST_ATTRIBUTES = new Set(["srcSet"]);

/** `location.assign("/x")`, `window.open("/x")`: method name → index of the URL argument. */
const LOCATION_METHODS: Record<string, number> = { assign: 0, replace: 0 };
const HISTORY_METHODS: Record<string, number> = { pushState: 2, replaceState: 2 };

type StringNode = ESTree.Literal | ESTree.TemplateLiteral;

function leadingText(node: ESTree.Node): string | null {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis[0]?.value.cooked ?? null;
  return null;
}

function isRootPath(text: string, ignore: string[]): boolean {
  if (!text.startsWith("/") || text.startsWith("//")) return false;
  return !ignore.some((prefix) => text === prefix || text.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`) || text.startsWith(`${prefix}?`) || text.startsWith(`${prefix}#`));
}

function memberName(node: ESTree.Node): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") return node.property.name;
  return null;
}

/** `location`, `window.location`, `document.location`, `globalThis.location`. */
function isLocation(node: ESTree.Node): boolean {
  return memberName(node) === "location";
}

/** `history`, `window.history`. */
function isHistory(node: ESTree.Node): boolean {
  return memberName(node) === "history";
}

/** `fetch`, `window.fetch`, `globalThis.fetch`, `self.fetch`. */
function isFetch(node: ESTree.Node): boolean {
  if (node.type === "Identifier") return node.name === "fetch";
  return node.type === "MemberExpression" && memberName(node) === "fetch" && node.object.type === "Identifier" && ["window", "globalThis", "self"].includes(node.object.name);
}

/**
 * True for a base that points at this app: `request.url`, `req.nextUrl`, `location.href`,
 * `window.location.origin`. `new URL("/login/oauth", provider.baseUrl)` targets another host.
 */
function isAppOrigin(node: ESTree.Node | undefined): boolean {
  if (!node || node.type !== "MemberExpression") return false;
  const property = memberName(node);
  if (isLocation(node.object)) return property === "href" || property === "origin";
  if (property !== "url" && property !== "nextUrl") return false;
  const owner = memberName(node.object);
  return owner === "request" || owner === "req";
}

const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description: "Require the base path on root-relative URLs that Next does not prefix on its own",
      url: "https://github.com/qwerty2944/next-runtime-basepath#lint-rule",
    },
    fixable: "code",
    schema: [
      {
        type: "object",
        properties: {
          ignore: { type: "array", items: { type: "string" } },
          helper: { type: "string" },
          importSource: { type: "string" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missing: "'{{path}}' is not prefixed with the base path. Wrap it in {{helper}}(...).",
      missingList: "'{{path}}' is not prefixed with the base path. Wrap each URL in {{helper}}(...).",
    },
  },

  create(context) {
    const options = (context.options[0] ?? {}) as Options;
    const ignore = options.ignore ?? [];
    const helper = options.helper ?? "withBasePath";
    const importSource = options.importSource ?? PLUGIN_NAME;
    const sourceCode = context.sourceCode;

    // The import is added by the first fix in the file only, so all fixes apply in one pass.
    let importPending: boolean | null = null;

    function needsImport(): boolean {
      if (importPending !== null) return importPending;
      const program = sourceCode.ast;
      const bound = program.body.some((statement) => {
        if (statement.type === "ImportDeclaration") return statement.specifiers.some((s) => s.local.name === helper);
        if (statement.type === "FunctionDeclaration") return statement.id?.name === helper;
        if (statement.type === "VariableDeclaration") return statement.declarations.some((d) => d.id.type === "Identifier" && d.id.name === helper);
        if (statement.type === "ExportNamedDeclaration" && statement.declaration) {
          const declaration = statement.declaration;
          if (declaration.type === "FunctionDeclaration") return declaration.id?.name === helper;
          if (declaration.type === "VariableDeclaration") return declaration.declarations.some((d) => d.id.type === "Identifier" && d.id.name === helper);
        }
        return false;
      });
      importPending = !bound;
      return importPending;
    }

    function importFix(fixer: Rule.RuleFixer): Rule.Fix {
      const program = sourceCode.ast;
      const existing = program.body.find(
        (s): s is ESTree.ImportDeclaration => s.type === "ImportDeclaration" && s.source.value === importSource && (s as { importKind?: string }).importKind !== "type" && s.specifiers.some((x) => x.type === "ImportSpecifier"),
      );
      if (existing) {
        const last = existing.specifiers[existing.specifiers.length - 1] as ESTree.Node;
        return fixer.insertTextAfter(last, `, ${helper}`);
      }
      const statement = `import { ${helper} } from "${importSource}";`;
      const imports = program.body.filter((s) => s.type === "ImportDeclaration");
      const lastImport = imports[imports.length - 1];
      if (lastImport) return fixer.insertTextAfter(lastImport, `\n${statement}`);
      // After directives ("use client") so they stay first.
      const directives = program.body.filter((s) => s.type === "ExpressionStatement" && "directive" in s && s.directive);
      const lastDirective = directives[directives.length - 1];
      if (lastDirective) return fixer.insertTextAfter(lastDirective, `\n${statement}`);
      return fixer.insertTextBeforeRange([0, 0], `${statement}\n`);
    }

    function report(node: StringNode, wrapAsJsxExpression: boolean, list = false): void {
      const text = leadingText(node);
      if (text === null || !isRootPath(text, ignore)) return;
      const data = { path: text.length > 40 ? `${text.slice(0, 37)}...` : text, helper };
      if (list) {
        context.report({ node, messageId: "missingList", data });
        return;
      }
      context.report({
        node,
        messageId: "missing",
        data,
        fix(fixer) {
          const original = sourceCode.getText(node);
          const wrapped = `${helper}(${original})`;
          const fixes = [fixer.replaceText(node, wrapAsJsxExpression ? `{${wrapped}}` : wrapped)];
          if (needsImport()) {
            importPending = false;
            fixes.unshift(importFix(fixer));
          }
          return fixes;
        },
      });
    }

    function checkArgument(node: ESTree.Node | undefined): void {
      if (node && (node.type === "Literal" || node.type === "TemplateLiteral")) report(node, false);
    }

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (isFetch(callee)) return checkArgument(node.arguments[0]);
        if (callee.type !== "MemberExpression") return;
        const method = memberName(callee);
        if (!method) return;
        if (isLocation(callee.object) && method in LOCATION_METHODS) return checkArgument(node.arguments[LOCATION_METHODS[method] as number]);
        if (isHistory(callee.object) && method in HISTORY_METHODS) return checkArgument(node.arguments[HISTORY_METHODS[method] as number]);
        if (method === "open" && memberName(callee.object) === "window") return checkArgument(node.arguments[0]);
        if (method === "sendBeacon" && memberName(callee.object) === "navigator") return checkArgument(node.arguments[0]);
        // headers.set("Location", "/x")
        if ((method === "set" || method === "append") && node.arguments.length >= 2) {
          const name = leadingText(node.arguments[0] as ESTree.Node);
          if (name?.toLowerCase() === "location") checkArgument(node.arguments[1]);
        }
      },

      NewExpression(node) {
        const name = memberName(node.callee);
        if (name === "Request" || name === "EventSource") return checkArgument(node.arguments[0]);
        // new URL("/x", request.url) drops the base path of the request. Other bases are other hosts.
        if (name === "URL" && isAppOrigin(node.arguments[1])) return checkArgument(node.arguments[0]);
      },

      AssignmentExpression(node) {
        const left = node.left;
        // location = "/x", window.location = "/x", location.href = "/x", location.pathname = "/x"
        if (isLocation(left) && left.type === "MemberExpression" && memberName(left.object) !== "location") return checkArgument(node.right);
        if (left.type === "Identifier" && left.name === "location") return checkArgument(node.right);
        if (left.type === "MemberExpression" && isLocation(left.object) && ["href", "pathname"].includes(memberName(left) ?? "")) return checkArgument(node.right);
      },

      // { headers: { Location: "/x" } }
      Property(node) {
        const key = node.key.type === "Identifier" ? node.key.name : leadingText(node.key);
        if (key?.toLowerCase() !== "location") return;
        const parent = (node as Rule.Node).parent;
        const holder = parent?.type === "ObjectExpression" ? (parent as Rule.Node).parent : null;
        const isHeaders =
          (holder?.type === "Property" && (holder.key.type === "Identifier" ? holder.key.name : leadingText(holder.key)) === "headers") ||
          (holder?.type === "NewExpression" && memberName(holder.callee) === "Headers");
        if (isHeaders) checkArgument(node.value);
      },

      // <a href="/x">, <img src="/x">, <form action="/x">; components such as <Link> are skipped.
      JSXAttribute(node: ESTree.Node) {
        const attribute = node as unknown as {
          name: { type: string; name: string };
          value: ESTree.Node | null;
          parent: { name: { type: string; name?: string } };
        };
        const element = attribute.parent.name;
        if (element.type !== "JSXIdentifier" || !element.name || !/^[a-z]/.test(element.name)) return;
        if (attribute.name.type !== "JSXIdentifier" || !URL_ATTRIBUTES.has(attribute.name.name)) return;
        const value = attribute.value;
        if (!value) return;
        const list = LIST_ATTRIBUTES.has(attribute.name.name);
        if (value.type === "Literal") return report(value, true, list);
        if ((value.type as string) === "JSXExpressionContainer") {
          const expression = (value as unknown as { expression: ESTree.Node }).expression;
          if (expression.type === "Literal" || expression.type === "TemplateLiteral") report(expression, false, list);
        }
      },
    } as Rule.RuleListener;
  },
};

const plugin: ESLint.Plugin & { configs: { recommended: Linter.Config } } = {
  meta: { name: PLUGIN_NAME },
  rules: { [RULE_NAME]: rule },
  configs: { recommended: {} },
};

/** Flat config: `export default [basePath.configs.recommended]`. */
plugin.configs.recommended = {
  name: "next-runtime-basepath/recommended",
  // ESLint only picks up .js/.mjs/.cjs on its own; App Router code is mostly .tsx.
  files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
  plugins: { [PLUGIN_NAME]: plugin },
  rules: { [`${PLUGIN_NAME}/${RULE_NAME}`]: "error" },
};

export default plugin;
export { rule as requireBasePath };
