/**
 * ESLint plugin: finds root-relative URLs that Next does not prefix with the base path.
 *
 * `<Link>`, `useRouter()` and `redirect()` add the base path on their own. A URL written by hand
 * does not, with this package or with a build-time `basePath`: `fetch("/api")`, `<a href="/x">`,
 * `<img src="/logo.png">`, a string `src` on `next/image` or `next/script`,
 * `location.href = "/login"`, a `Location` header.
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

/** Attributes of plain HTML elements that take a URL. Components such as `<Link>` are left alone. */
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formAction", "poster", "data", "srcSet"]);
/** Attributes whose value is a list, so a fix would have to rewrite each entry: report only. */
const LIST_ATTRIBUTES = new Set(["srcSet"]);

/**
 * Components that pass a string `src` through without the base path. A statically imported
 * image (`src={logo}`) is prefixed by Next and is not a string literal, so it is not reported.
 */
const SRC_COMPONENT_SOURCES = new Set(["next/image", "next/legacy/image", "next/script"]);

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

const GLOBAL_OBJECTS = ["window", "document", "globalThis", "self"];

/** `location`, `window.location`, `document.location`, `globalThis.location`, `self.location`. */
function isLocation(node: ESTree.Node): boolean {
  if (node.type === "Identifier") return node.name === "location";
  return node.type === "MemberExpression" && memberName(node) === "location" && node.object.type === "Identifier" && GLOBAL_OBJECTS.includes(node.object.name);
}

/** `<anything>.location`, e.g. `iframe.contentWindow.location`: probably a location, but not certainly. */
function isOtherLocation(node: ESTree.Node): boolean {
  return node.type === "MemberExpression" && memberName(node) === "location" && !isLocation(node);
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

/**
 * Whether the receiver of `.set("Location", …)` / `.append(…)` holds HTTP headers: `"yes"` for
 * `headers`, `responseHeaders`, `res.headers`, `new Headers()` (or a variable initialised with
 * one of those), `"no"` for URL parameters, `"maybe"` for anything else.
 */
function headersLike(receiver: ESTree.Node, at: ESTree.Node, sourceCode?: { getScope(node: ESTree.Node): any }): "yes" | "no" | "maybe" {
  const classify = (node: ESTree.Node): "yes" | "no" | "maybe" | null => {
    if (node.type === "NewExpression") {
      const name = memberName(node.callee);
      if (name === "Headers") return "yes";
      if (name === "URLSearchParams" || name === "FormData") return "no";
      return null;
    }
    const name = memberName(node);
    if (!name) return null;
    if (/headers$/i.test(name)) return "yes";
    if (/params$|^query$/i.test(name)) return "no";
    return null;
  };
  const direct = classify(receiver);
  if (direct) return direct;
  // `const h = new Headers(); h.set(...)`, `const p = new URLSearchParams(); p.set(...)`
  if (receiver.type === "Identifier" && sourceCode) {
    for (let scope = sourceCode.getScope(at); scope; scope = scope.upper) {
      const variable = scope.set.get(receiver.name);
      if (!variable) continue;
      const definition = variable.defs[0];
      const init = definition?.node?.type === "VariableDeclarator" && definition.node.id.type === "Identifier" ? definition.node.init : null;
      return (init && classify(init)) || "maybe";
    }
  }
  return "maybe";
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
    // An `import` cannot be added to a CommonJS file. The wrap alone is fine when the helper is in scope.
    const sourceType = (context.languageOptions as { sourceType?: string } | undefined)?.sourceType;
    const canImport = sourceType !== "commonjs" && sourceType !== "script" && !/\.cjs$/i.test(context.filename ?? "");
    /** Local names of the default imports of `next/image`, `next/legacy/image`, `next/script`. */
    const srcComponents = new Set<string>();

    /**
     * How the helper can be used at `node`: `"bound"` when the file already declares it at the
     * top level (an import from anywhere, a function, a variable), `"import"` when nothing in
     * scope has the name, `"shadowed"` when a local binding (a parameter, an inner variable)
     * with that name would be called instead.
     */
    function helperBinding(node: ESTree.Node): "bound" | "import" | "shadowed" {
      for (let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(helper);
        if (!variable) continue;
        // Globals declared in the config have no definitions in the file, but they are bound.
        if (scope.type === "global" || scope.type === "module" || scope.block.type === "Program") return "bound";
        return "shadowed";
      }
      return "import";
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

    interface ReportOptions {
      /** A JSX attribute string: the wrap needs braces, and the value is re-quoted from its cooked form. */
      jsxAttribute?: boolean;
      /** A list of URLs (`srcSet`): report only. */
      list?: boolean;
      /** Not certain enough that this is a URL of the app to rewrite it: report only. */
      noFix?: boolean;
    }

    function report(node: StringNode, { jsxAttribute = false, list = false, noFix = false }: ReportOptions = {}): void {
      const text = leadingText(node);
      if (text === null || !isRootPath(text, ignore)) return;
      const data = { path: text.length > 40 ? `${text.slice(0, 37)}...` : text, helper };
      if (list) {
        context.report({ node, messageId: "missingList", data });
        return;
      }
      const binding = helperBinding(node);
      if (noFix || binding === "shadowed" || (binding === "import" && !canImport)) {
        context.report({ node, messageId: "missing", data });
        return;
      }
      context.report({
        node,
        messageId: "missing",
        data,
        fix(fixer) {
          // A JSX attribute is not a JS string: `&amp;` is an entity there and `\` is literal.
          const original = jsxAttribute ? JSON.stringify(text) : sourceCode.getText(node);
          const wrapped = `${helper}(${original})`;
          const fixes = [fixer.replaceText(node, jsxAttribute ? `{${wrapped}}` : wrapped)];
          // Every fix carries the import. ESLint applies overlapping fixes in later passes, by
          // which time the import exists, so the file ends up with exactly one. A fix that only
          // the first report carried would be lost whenever that report is disabled or skipped.
          if (binding === "import") fixes.unshift(importFix(fixer));
          return fixes;
        },
      });
    }

    function checkArgument(node: ESTree.Node | undefined, noFix = false): void {
      if (node && (node.type === "Literal" || node.type === "TemplateLiteral")) report(node, { noFix });
    }

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (isFetch(callee)) return checkArgument(node.arguments[0]);
        if (callee.type !== "MemberExpression") return;
        const method = memberName(callee);
        if (!method) return;
        if (isLocation(callee.object) && method in LOCATION_METHODS) return checkArgument(node.arguments[LOCATION_METHODS[method] as number]);
        if (isOtherLocation(callee.object) && method in LOCATION_METHODS) return checkArgument(node.arguments[LOCATION_METHODS[method] as number], true);
        if (isHistory(callee.object) && method in HISTORY_METHODS) return checkArgument(node.arguments[HISTORY_METHODS[method] as number]);
        if (method === "open" && memberName(callee.object) === "window") return checkArgument(node.arguments[0]);
        if (method === "sendBeacon" && memberName(callee.object) === "navigator") return checkArgument(node.arguments[0]);
        // headers.set("Location", "/x"); not searchParams.set("location", "/x")
        if ((method === "set" || method === "append") && node.arguments.length >= 2) {
          const name = leadingText(node.arguments[0] as ESTree.Node);
          if (name?.toLowerCase() !== "location") return;
          const receiver = headersLike(callee.object, node, sourceCode);
          if (receiver !== "no") checkArgument(node.arguments[1], receiver === "maybe");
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
        // location = "/x", window.location = "/x"; not state.location = "/x"
        if (isLocation(left)) return checkArgument(node.right);
        if (left.type !== "MemberExpression" || !["href", "pathname"].includes(memberName(left) ?? "")) return;
        // location.href = "/x", window.location.pathname = "/x"
        if (isLocation(left.object)) return checkArgument(node.right);
        // frame.contentWindow.location.href = "/x": most likely a navigation, but not certainly this app.
        if (isOtherLocation(left.object)) return checkArgument(node.right, true);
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

      ImportDeclaration(node) {
        if (typeof node.source.value !== "string" || !SRC_COMPONENT_SOURCES.has(node.source.value)) return;
        for (const specifier of node.specifiers) {
          const isDefault = specifier.type === "ImportDefaultSpecifier" || (specifier.type === "ImportSpecifier" && memberName(specifier.imported as ESTree.Node) === "default");
          if (isDefault) srcComponents.add(specifier.local.name);
        }
      },

      // <a href="/x">, <img src="/x">, <form action="/x">, <Image src="/x"> from next/image;
      // other components such as <Link> are skipped.
      JSXAttribute(node: ESTree.Node) {
        const attribute = node as unknown as {
          name: { type: string; name: string };
          value: ESTree.Node | null;
          parent: { name: { type: string; name?: string } };
        };
        const element = attribute.parent.name;
        if (element.type !== "JSXIdentifier" || !element.name || attribute.name.type !== "JSXIdentifier") return;
        if (/^[a-z]/.test(element.name) ? !URL_ATTRIBUTES.has(attribute.name.name) : !(srcComponents.has(element.name) && attribute.name.name === "src")) return;
        const value = attribute.value;
        if (!value) return;
        const list = LIST_ATTRIBUTES.has(attribute.name.name);
        if (value.type === "Literal") return report(value, { jsxAttribute: true, list });
        if ((value.type as string) === "JSXExpressionContainer") {
          const expression = (value as unknown as { expression: ESTree.Node }).expression;
          if (expression.type === "Literal" || expression.type === "TemplateLiteral") report(expression, { list });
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
// `require("next-runtime-basepath/eslint")` returns the module object, not the default export.
// These make it usable as the plugin as well: `require(...).configs.recommended`.
export const configs: { recommended: Linter.Config } = plugin.configs;
export const rules: Record<string, Rule.RuleModule> = plugin.rules as Record<string, Rule.RuleModule>;
export const meta: { name?: string } = plugin.meta as { name?: string };
