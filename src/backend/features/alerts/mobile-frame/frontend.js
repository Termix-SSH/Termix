// src/frontend/index.tsx
import { PanelShell } from "@termix-ssh/plugin-sdk/ui";

// node_modules/lucide-react/dist/esm/createLucideIcon.mjs
import { forwardRef as forwardRef2, createElement as createElement3 } from "react";

// node_modules/lucide-react/dist/esm/shared/src/utils/toKebabCase.mjs
var toKebabCase = (value) => (value.match(/\d+[xX]\d+|[A-Z]?[a-z]+|[A-Z]|\d+/g) ?? []).join("-").toLowerCase();

// node_modules/lucide-react/dist/esm/shared/src/utils/toLucideIconData.mjs
function toLucideIconData(iconName, iconNode, aliases = []) {
  if (iconNode == null) {
    throw new Error("[lucide]: iconNode is required when icon name is used");
  }
  return {
    name: toKebabCase(iconName),
    size: 24,
    node: iconNode,
    ...aliases.length > 0 ? { aliases } : {}
  };
}

// node_modules/lucide-react/dist/esm/shared/src/utils/toCamelCase.mjs
var toCamelCase = (string) => {
  let out = "";
  let upperNext = false;
  for (const ch of string) {
    if (ch === "-" || ch === "_" || ch <= " ") {
      upperNext = out.length > 0;
      continue;
    }
    if (out.length === 0) {
      out += ch.toLowerCase();
    } else {
      out += upperNext ? ch.toUpperCase() : ch;
    }
    upperNext = false;
  }
  return out;
};

// node_modules/lucide-react/dist/esm/shared/src/utils/toPascalCase.mjs
var toPascalCase = (string) => {
  const camelCase = toCamelCase(string);
  return camelCase.charAt(0).toUpperCase() + camelCase.slice(1);
};

// node_modules/lucide-react/dist/esm/Icon.mjs
import { forwardRef, createElement as createElement2 } from "react";

// node_modules/lucide-react/dist/esm/shared/src/utils/mergeClasses.mjs
var mergeClasses = (...classes) => {
  const tokens = /* @__PURE__ */ new Set();
  for (const cls of classes) {
    if (typeof cls !== "string") continue;
    for (const token of cls.split(/\s+/)) {
      if (token) tokens.add(token);
    }
  }
  return [...tokens].join(" ");
};

// node_modules/lucide-react/dist/esm/shared/src/build/defaultAttributes.mjs
var defaultAttributes = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 2,
  "stroke-linecap": "round",
  "stroke-linejoin": "round"
};

// node_modules/lucide-react/dist/esm/shared/src/build/buildLucideIconNode.mjs
function isDefined(value) {
  return value !== null && value !== void 0;
}
function buildLucideIconNode(icon, params = {}) {
  const attributeNames = params.attributeNames ?? {};
  const getAttributeName = (attributeName) => attributeNames[attributeName] ?? attributeName;
  const viewBoxWidth = icon.size ?? icon.width ?? defaultAttributes["width"];
  const viewBoxHeight = icon.size ?? icon.height ?? defaultAttributes["height"];
  const aliasClassNames = icon.aliases?.filter((alias) => typeof alias === "string" && alias.trim() !== "").map((alias) => `lucide-${alias}`) ?? [];
  const iconClassNames = [...icon.name ? [`lucide-${icon.name}`] : [], ...aliasClassNames];
  const classNamesFromClassName = params.className?.split(" ").filter(Boolean) ?? [];
  const className = params.includeDefaultClasses === false ? mergeClasses(...classNamesFromClassName) : mergeClasses("lucide", ...iconClassNames, ...classNamesFromClassName);
  let calculatedStrokeWidth = params.strokeWidth ?? defaultAttributes["stroke-width"];
  if (params.absoluteStrokeWidth) {
    const scaled = Number(calculatedStrokeWidth) * Number(icon.size ?? icon.width ?? defaultAttributes["width"]) / Number(params.size ?? params.width ?? defaultAttributes["width"]);
    if (Number.isFinite(scaled)) calculatedStrokeWidth = scaled;
  }
  const attributes = {
    ...Object.entries(defaultAttributes).reduce((attrs, [attrName, value]) => {
      attrs[getAttributeName(attrName)] = value;
      return attrs;
    }, {}),
    ..."color" in params && params.color && {
      [getAttributeName("stroke")]: params.color
    },
    ..."size" in params && isDefined(params.size) && {
      [getAttributeName("width")]: params.size,
      [getAttributeName("height")]: params.size
    },
    ..."width" in params && isDefined(params.width) && {
      [getAttributeName("width")]: params.width
    },
    ..."height" in params && isDefined(params.height) && {
      [getAttributeName("height")]: params.height
    },
    [getAttributeName("stroke-width")]: calculatedStrokeWidth,
    ...className && {
      [getAttributeName("class")]: className
    },
    [getAttributeName("viewBox")]: `0 0 ${viewBoxWidth} ${viewBoxHeight}`,
    ...params.hasA11yProp === false ? {
      [getAttributeName("aria-hidden")]: "true"
    } : {},
    ..."attributes" in params && params.attributes
  };
  return [
    "svg",
    attributes,
    icon.node.map((child) => {
      const [name, attrs, children] = child;
      const nextAttrs = params.nonScalingStroke ? { [getAttributeName("vector-effect")]: "non-scaling-stroke", ...attrs } : attrs;
      return children ? [name, nextAttrs, children] : [name, nextAttrs];
    })
  ];
}

// node_modules/lucide-react/dist/esm/shared/src/build/buildLucideIconForReact.mjs
function buildLucideIconForReact(icon, params = {}) {
  return buildLucideIconNode(icon, {
    ...params,
    attributeNames: {
      ...params.attributeNames,
      class: "className",
      "stroke-width": "strokeWidth",
      "stroke-linecap": "strokeLinecap",
      "stroke-linejoin": "strokeLinejoin",
      "vector-effect": "vectorEffect"
    }
  });
}

// node_modules/lucide-react/dist/esm/shared/src/utils/hasA11yProp.mjs
var hasA11yProp = (props) => {
  if (props == null || typeof props !== "object") {
    return false;
  }
  for (const prop in props) {
    if (Object.prototype.hasOwnProperty.call(props, prop) && (prop.startsWith("aria-") || prop === "role" || prop === "title") && props[prop] != null) {
      return true;
    }
  }
  return false;
};

// node_modules/lucide-react/dist/esm/context.mjs
import { createContext, useContext, useMemo, createElement } from "react";
var LucideContext = createContext({});
var useLucideContext = () => useContext(LucideContext);

// node_modules/lucide-react/dist/esm/Icon.mjs
var Icon = forwardRef(
  ({
    color,
    size,
    width,
    height,
    strokeWidth,
    absoluteStrokeWidth,
    nonScalingStroke,
    className = "",
    children,
    iconNode = [],
    icon = {
      node: iconNode,
      aliases: [],
      size: 24
    },
    ...rest
  }, ref) => {
    const {
      size: contextSize = 24,
      strokeWidth: contextStrokeWidth = 2,
      absoluteStrokeWidth: contextAbsoluteStrokeWidth = false,
      nonScalingStroke: contextNonScalingStroke = false,
      color: contextColor = "currentColor",
      className: contextClass = ""
    } = useLucideContext() ?? {};
    const hasAccessibleProp = Boolean(children) || hasA11yProp(rest);
    const [name, svgAttributes, builtIconNode = []] = buildLucideIconForReact(icon, {
      color: color ?? contextColor,
      width: width ?? size ?? contextSize,
      height: height ?? size ?? contextSize,
      strokeWidth: strokeWidth ?? contextStrokeWidth,
      absoluteStrokeWidth: absoluteStrokeWidth ?? contextAbsoluteStrokeWidth,
      nonScalingStroke: nonScalingStroke ?? contextNonScalingStroke,
      className: mergeClasses(contextClass, className),
      hasA11yProp: hasAccessibleProp,
      attributes: rest
    });
    return createElement2(
      name,
      {
        ref,
        ...svgAttributes
      },
      [
        ...builtIconNode.map(([tag, attrs]) => createElement2(tag, attrs)),
        ...Array.isArray(children) ? children : [children]
      ]
    );
  }
);

// node_modules/lucide-react/dist/esm/createLucideIcon.mjs
function createLucideIcon(iconDataOrName, iconNode = [], aliases = []) {
  const iconData = typeof iconDataOrName === "string" ? toLucideIconData(iconDataOrName, iconNode, aliases) : iconDataOrName;
  const Component = forwardRef2(
    ({ className, ...props }, ref) => createElement3(Icon, {
      ref,
      icon: iconData,
      className,
      ...props
    })
  );
  if (iconData.name) {
    Component.displayName = toPascalCase(iconData.name);
  }
  return Component;
}

// node_modules/lucide-react/dist/esm/icons/bell-off.mjs
var __iconData = {
  name: "bell-off",
  size: 24,
  node: [
    ["path", { d: "M10.268 21a2 2 0 0 0 3.464 0", key: "vwvbt9" }],
    [
      "path",
      {
        d: "M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742",
        key: "178tsu"
      }
    ],
    ["path", { d: "m2 2 20 20", key: "1ooewy" }],
    ["path", { d: "M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05", key: "1hqiys" }]
  ]
};
__iconData.node;
var BellOff = createLucideIcon(__iconData);

// node_modules/lucide-react/dist/esm/icons/bell.mjs
var __iconData2 = {
  name: "bell",
  size: 24,
  node: [
    ["path", { d: "M10.268 21a2 2 0 0 0 3.464 0", key: "vwvbt9" }],
    [
      "path",
      {
        d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",
        key: "11g9vi"
      }
    ]
  ]
};
__iconData2.node;
var Bell = createLucideIcon(__iconData2);

// node_modules/lucide-react/dist/esm/icons/check-check.mjs
var __iconData3 = {
  name: "check-check",
  size: 24,
  node: [
    ["path", { d: "M18 6 7 17l-5-5", key: "116fxf" }],
    ["path", { d: "m22 10-7.5 7.5L13 16", key: "ke71qq" }]
  ]
};
__iconData3.node;
var CheckCheck = createLucideIcon(__iconData3);

// node_modules/lucide-react/dist/esm/icons/check.mjs
var __iconData4 = {
  name: "check",
  size: 24,
  node: [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]]
};
__iconData4.node;
var Check = createLucideIcon(__iconData4);

// node_modules/lucide-react/dist/esm/icons/circle-check-big.mjs
var __iconData5 = {
  name: "circle-check-big",
  size: 24,
  node: [
    ["path", { d: "M21.801 10A10 10 0 1 1 17 3.335", key: "yps3ct" }],
    ["path", { d: "m9 11 3 3L22 4", key: "1pflzl" }]
  ],
  aliases: ["check-circle"]
};
__iconData5.node;
var CircleCheckBig = createLucideIcon(__iconData5);

// node_modules/lucide-react/dist/esm/icons/circle-check.mjs
var __iconData6 = {
  name: "circle-check",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "m16 9-5.5 5.5L8 12", key: "xofnsj" }]
  ],
  aliases: ["check-circle-2"]
};
__iconData6.node;
var CircleCheck = createLucideIcon(__iconData6);

// node_modules/lucide-react/dist/esm/icons/circle-exclamation-point.mjs
var __iconData7 = {
  name: "circle-exclamation-point",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["line", { x1: "12", x2: "12", y1: "8", y2: "12", key: "1pkeuh" }],
    ["line", { x1: "12", x2: "12.01", y1: "16", y2: "16", key: "4dfq90" }]
  ],
  aliases: ["alert-circle", "circle-alert"]
};
__iconData7.node;
var CircleExclamationPoint = createLucideIcon(__iconData7);

// node_modules/lucide-react/dist/esm/icons/external-link.mjs
var __iconData8 = {
  name: "external-link",
  size: 24,
  node: [
    ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
    ["path", { d: "M10 14 21 3", key: "gplh6r" }],
    ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
  ]
};
__iconData8.node;
var ExternalLink = createLucideIcon(__iconData8);

// node_modules/lucide-react/dist/esm/icons/info.mjs
var __iconData9 = {
  name: "info",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "M12 16v-4", key: "1dtifu" }],
    ["path", { d: "M12 8h.01", key: "e9boi3" }]
  ]
};
__iconData9.node;
var Info = createLucideIcon(__iconData9);

// node_modules/lucide-react/dist/esm/icons/loader-circle.mjs
var __iconData10 = {
  name: "loader-circle",
  size: 24,
  node: [["path", { d: "M21 12a9 9 0 1 1-6.219-8.56", key: "13zald" }]],
  aliases: ["loader-2"]
};
__iconData10.node;
var LoaderCircle = createLucideIcon(__iconData10);

// node_modules/lucide-react/dist/esm/icons/mail-open.mjs
var __iconData11 = {
  name: "mail-open",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
        key: "1jhwl8"
      }
    ],
    ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
  ]
};
__iconData11.node;
var MailOpen = createLucideIcon(__iconData11);

// node_modules/lucide-react/dist/esm/icons/mail.mjs
var __iconData12 = {
  name: "mail",
  size: 24,
  node: [
    ["path", { d: "m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7", key: "132q7q" }],
    ["rect", { x: "2", y: "4", width: "20", height: "16", rx: "2", key: "izxlao" }]
  ]
};
__iconData12.node;
var Mail = createLucideIcon(__iconData12);

// node_modules/lucide-react/dist/esm/icons/maximize-2.mjs
var __iconData13 = {
  name: "maximize-2",
  size: 24,
  node: [
    ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
    ["path", { d: "m21 3-7 7", key: "1l2asr" }],
    ["path", { d: "m3 21 7-7", key: "tjx5ai" }],
    ["path", { d: "M9 21H3v-6", key: "wtvkvv" }]
  ]
};
__iconData13.node;
var Maximize2 = createLucideIcon(__iconData13);

// node_modules/lucide-react/dist/esm/icons/octagon-exclamation-point.mjs
var __iconData14 = {
  name: "octagon-exclamation-point",
  size: 24,
  node: [
    ["path", { d: "M12 16h.01", key: "1drbdi" }],
    ["path", { d: "M12 8v4", key: "1got3b" }],
    [
      "path",
      {
        d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
        key: "1fd625"
      }
    ]
  ],
  aliases: ["alert-octagon", "octagon-alert"]
};
__iconData14.node;
var OctagonExclamationPoint = createLucideIcon(__iconData14);

// node_modules/lucide-react/dist/esm/icons/pencil.mjs
var __iconData15 = {
  name: "pencil",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
        key: "1a8usu"
      }
    ],
    ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
  ]
};
__iconData15.node;
var Pencil = createLucideIcon(__iconData15);

// node_modules/lucide-react/dist/esm/icons/radio.mjs
var __iconData16 = {
  name: "radio",
  size: 24,
  node: [
    ["path", { d: "M16.247 7.761a6 6 0 0 1 0 8.478", key: "1fwjs5" }],
    ["path", { d: "M19.075 4.933a10 10 0 0 1 0 14.134", key: "ehdyv1" }],
    ["path", { d: "M4.925 19.067a10 10 0 0 1 0-14.134", key: "1q22gi" }],
    ["path", { d: "M7.753 16.239a6 6 0 0 1 0-8.478", key: "r2q7qm" }],
    ["circle", { cx: "12", cy: "12", r: "2", key: "1c9p78" }]
  ]
};
__iconData16.node;
var Radio = createLucideIcon(__iconData16);

// node_modules/lucide-react/dist/esm/icons/route.mjs
var __iconData17 = {
  name: "route",
  size: 24,
  node: [
    ["path", { d: "M9 5h8.5a1 1 0 010 7h-11a1 1 0 000 7H15", key: "1r1aam" }],
    ["circle", { cx: "18", cy: "19", r: "3", key: "1xt0gg" }],
    ["circle", { cx: "6", cy: "5", r: "3", key: "151irh" }]
  ]
};
__iconData17.node;
var Route = createLucideIcon(__iconData17);

// node_modules/lucide-react/dist/esm/icons/send.mjs
var __iconData18 = {
  name: "send",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
        key: "1ffxy3"
      }
    ],
    ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
  ]
};
__iconData18.node;
var Send = createLucideIcon(__iconData18);

// node_modules/lucide-react/dist/esm/icons/sliders-horizontal.mjs
var __iconData19 = {
  name: "sliders-horizontal",
  size: 24,
  node: [
    ["path", { d: "M10 5H3", key: "1qgfaw" }],
    ["path", { d: "M12 19H3", key: "yhmn1j" }],
    ["path", { d: "M14 3v4", key: "1sua03" }],
    ["path", { d: "M16 17v4", key: "1q0r14" }],
    ["path", { d: "M21 12h-9", key: "1o4lsq" }],
    ["path", { d: "M21 19h-5", key: "1rlt1p" }],
    ["path", { d: "M21 5h-7", key: "1oszz2" }],
    ["path", { d: "M8 10v4", key: "tgpxqk" }],
    ["path", { d: "M8 12H3", key: "a7s4jb" }]
  ]
};
__iconData19.node;
var SlidersHorizontal = createLucideIcon(__iconData19);

// node_modules/lucide-react/dist/esm/icons/trash.mjs
var __iconData20 = {
  name: "trash",
  size: 24,
  node: [
    ["path", { d: "M10 11v6", key: "nco0om" }],
    ["path", { d: "M14 11v6", key: "outv1u" }],
    ["path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", key: "miytrc" }],
    ["path", { d: "M3 6h18", key: "d0wm0j" }],
    ["path", { d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", key: "e791ji" }]
  ],
  aliases: ["trash-2"]
};
__iconData20.node;
var Trash = createLucideIcon(__iconData20);

// node_modules/lucide-react/dist/esm/icons/triangle-exclamation-point.mjs
var __iconData21 = {
  name: "triangle-exclamation-point",
  size: 24,
  node: [
    [
      "path",
      {
        d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
        key: "wmoenq"
      }
    ],
    ["path", { d: "M12 9v4", key: "juzpu7" }],
    ["path", { d: "M12 17h.01", key: "p32p05" }]
  ],
  aliases: ["alert-triangle", "triangle-alert"]
};
__iconData21.node;
var TriangleExclamationPoint = createLucideIcon(__iconData21);

// node_modules/lucide-react/dist/esm/icons/x.mjs
var __iconData22 = {
  name: "x",
  size: 24,
  node: [
    ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
    ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
  ]
};
__iconData22.node;
var X = createLucideIcon(__iconData22);

// src/frontend/index.tsx
import {
  usePermission,
  useTranslation as useTranslation9
} from "@termix-ssh/plugin-sdk/frontend";

// src/frontend/AlertToaster.tsx
import { useEffect, useMemo as useMemo2, useRef } from "react";
import { toast } from "sonner";
import {
  usePluginApi,
  useSettings,
  useTabs,
  useTranslation
} from "@termix-ssh/plugin-sdk/frontend";
import { Button as Button2 } from "@termix-ssh/plugin-sdk/ui";

// src/frontend/actions.tsx
import { Button, cn } from "@termix-ssh/plugin-sdk/ui";
import { jsx, jsxs } from "react/jsx-runtime";
function itemActions(item) {
  const raw = item.context?.actions;
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (action) => !!action && typeof action === "object" && typeof action.label === "string" && (typeof action.url === "string" && /^https?:\/\//i.test(action.url) || typeof action.tab === "string")
  );
}
function itemDisplay(item) {
  return item.context?.display === "popup" ? "popup" : "inbox";
}
function ActionButtons({
  actions,
  openTab,
  onAction,
  className
}) {
  if (actions.length === 0) return null;
  return /* @__PURE__ */ jsx("div", { className: cn("flex flex-wrap gap-1.5", className), children: actions.map(
    (action, index) => action.url ? /* @__PURE__ */ jsx(
      Button,
      {
        asChild: true,
        size: "xs",
        variant: index === 0 ? "default" : "outline",
        children: /* @__PURE__ */ jsxs(
          "a",
          {
            href: action.url,
            target: "_blank",
            rel: "noopener noreferrer",
            onClick: (event) => {
              event.stopPropagation();
              onAction?.(action);
            },
            children: [
              action.label,
              /* @__PURE__ */ jsx(ExternalLink, {})
            ]
          }
        )
      },
      index
    ) : /* @__PURE__ */ jsx(
      Button,
      {
        size: "xs",
        variant: index === 0 ? "default" : "outline",
        onClick: (event) => {
          event.stopPropagation();
          openTab(action.tab);
          onAction?.(action);
        },
        children: action.label
      },
      index
    )
  ) });
}

// src/frontend/api.ts
function apiError(error, action) {
  const data = error?.response?.data;
  return new Error(
    data?.error || data?.message || (error instanceof Error ? error.message : `Failed to ${action}`)
  );
}
async function call(action, request) {
  try {
    return (await request()).data;
  } catch (error) {
    throw apiError(error, action);
  }
}
function query(params) {
  const search = new URLSearchParams();
  if (params.unread) search.set("unread", "true");
  if (params.source) search.set("source", params.source);
  if (params.severity) search.set("severity", params.severity);
  if (params.limit) search.set("limit", String(params.limit));
  if (params.before) search.set("before", String(params.before));
  const text = search.toString();
  return text ? `?${text}` : "";
}
function createAlertsApi(api) {
  return {
    items: (params = {}) => call(
      "load alerts",
      () => api.get(`/items${query(params)}`)
    ),
    unread: () => call("count alerts", () => api.get("/unread")),
    setRead: (ids, read = true) => call(
      "update alerts",
      () => api.post(
        "/items/read",
        ids === "all" ? { all: true, read } : { ids, read }
      )
    ),
    remove: (id) => call(
      "delete alert",
      () => api.delete(`/items/${id}`)
    ),
    clear: (onlyRead) => call(
      "clear alerts",
      () => api.delete(`/items${onlyRead ? "?read=true" : ""}`)
    ),
    categories: () => call(
      "load categories",
      () => api.get("/categories")
    ),
    meta: () => call("load channel types", () => api.get("/meta")),
    channels: () => call("load channels", () => api.get("/channels")),
    channel: (id) => call("load channel", () => api.get(`/channels/${id}`)),
    createChannel: (input) => call("create channel", () => api.post("/channels", input)),
    updateChannel: (id, input) => call(
      "update channel",
      () => api.put(`/channels/${id}`, input)
    ),
    deleteChannel: (id) => call(
      "delete channel",
      () => api.delete(`/channels/${id}`)
    ),
    testChannel: async (id) => {
      const result = await call(
        "test channel",
        () => api.post(`/channels/${id}/test`)
      );
      if (!result.success) throw new Error(result.error || "Test failed");
    },
    rules: () => call("load rules", () => api.get("/rules")),
    createRule: (input) => call("create rule", () => api.post("/rules", input)),
    updateRule: (id, input) => call("update rule", () => api.put(`/rules/${id}`, input)),
    deleteRule: (id) => call(
      "delete rule",
      () => api.delete(`/rules/${id}`)
    )
  };
}

// src/frontend/markdown.tsx
import { cn as cn2 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx2 } from "react/jsx-runtime";
var INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s](?:[^*]*[^*\s])?)\*|_([^_\s](?:[^_]*[^_\s])?)_|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;
var isWebUrl = (url) => /^https?:\/\/\S+$/i.test(url);
function Link({ href, children }) {
  return /* @__PURE__ */ jsx2(
    "a",
    {
      href,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "text-accent-brand hover:underline",
      onClick: (event) => event.stopPropagation(),
      children
    }
  );
}
function inline(text, key = "i") {
  const out = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const id = `${key}-${n++}`;
    const [whole, code, bold, label, href, star, under, bare] = match;
    if (code !== void 0) {
      out.push(
        /* @__PURE__ */ jsx2("code", { className: "bg-muted px-1 font-mono text-[0.95em]", children: code }, id)
      );
    } else if (bold !== void 0) {
      out.push(
        /* @__PURE__ */ jsx2("strong", { className: "font-semibold text-foreground", children: inline(bold, id) }, id)
      );
    } else if (label !== void 0) {
      out.push(
        isWebUrl(href) ? /* @__PURE__ */ jsx2(Link, { href, children: inline(label, id) }, id) : /* @__PURE__ */ jsx2("span", { children: inline(label, id) }, id)
      );
    } else if (star !== void 0 || under !== void 0) {
      out.push(/* @__PURE__ */ jsx2("em", { children: inline(star ?? under, id) }, id));
    } else if (bare !== void 0) {
      out.push(
        /* @__PURE__ */ jsx2(Link, { href: bare, children: bare }, id)
      );
    } else {
      out.push(whole);
    }
    last = start + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function blocks(text) {
  const out = [];
  let current = null;
  const flush = () => {
    if (current) out.push(current);
    current = null;
  };
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push({ kind: "heading", text: heading[1] });
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    const listKind = bullet ? "ul" : numbered ? "ol" : null;
    if (listKind) {
      if (current?.kind !== listKind) {
        flush();
        current = { kind: listKind, items: [] };
      }
      current.items.push((bullet ?? numbered)[1]);
      continue;
    }
    if (current?.kind !== "p") {
      flush();
      current = { kind: "p", lines: [] };
    }
    current.lines.push(line);
  }
  flush();
  return out;
}
function Markdown({
  text,
  className
}) {
  return /* @__PURE__ */ jsx2("div", { className: cn2("space-y-1.5 break-words", className), children: blocks(text).map((block, index) => {
    const key = `b${index}`;
    if (block.kind === "heading") {
      return /* @__PURE__ */ jsx2("p", { className: "font-semibold text-foreground", children: inline(block.text, key) }, key);
    }
    if (block.kind === "p") {
      return /* @__PURE__ */ jsx2("p", { children: inline(block.lines.join(" "), key) }, key);
    }
    const List = block.kind;
    return /* @__PURE__ */ jsx2(
      List,
      {
        className: cn2(
          "flex flex-col gap-0.5 pl-4",
          List === "ul" ? "list-disc" : "list-decimal"
        ),
        children: block.items.map((item, itemIndex) => /* @__PURE__ */ jsx2("li", { children: inline(item, `${key}-${itemIndex}`) }, `${key}-${itemIndex}`))
      },
      key
    );
  }) });
}

// src/types.ts
var CHANNEL_TYPES = [
  "webhook",
  "ntfy",
  "discord",
  "telegram",
  "slack",
  "teams",
  "gotify",
  "pushover",
  "matrix",
  "email",
  "mobile"
];
var CREATABLE_CHANNEL_TYPES = CHANNEL_TYPES.filter(
  (type) => type !== "mobile"
);
var SEVERITIES = ["info", "success", "warning", "critical"];
var ANNOUNCEMENT_SOURCE = "termix";
var RANK = {
  info: 0,
  success: 0,
  warning: 1,
  critical: 2
};
function severityRank(severity) {
  return RANK[severity];
}

// src/frontend/popups.ts
function shouldPopUp(item, level) {
  if (level === "off") return false;
  if (level === "all") return true;
  return severityRank(item.severity) >= severityRank(level);
}

// src/frontend/AlertToaster.tsx
import { jsx as jsx3, jsxs as jsxs2 } from "react/jsx-runtime";
function AnnouncementCard({
  item,
  labels,
  openTab,
  onClose,
  onView
}) {
  return /* @__PURE__ */ jsxs2(
    "div",
    {
      role: "region",
      "aria-label": item.title,
      className: "flex w-[356px] max-w-[calc(100vw-2rem)] flex-col gap-2 border border-border bg-popover p-3 text-popover-foreground shadow-lg",
      children: [
        /* @__PURE__ */ jsxs2("div", { className: "flex items-start gap-2", children: [
          /* @__PURE__ */ jsx3("span", { className: "flex-1 text-sm font-semibold", children: item.title }),
          /* @__PURE__ */ jsx3(
            Button2,
            {
              size: "icon-xs",
              variant: "ghost",
              "aria-label": labels.close,
              onClick: onClose,
              children: /* @__PURE__ */ jsx3(X, {})
            }
          )
        ] }),
        item.body && /* @__PURE__ */ jsx3(
          Markdown,
          {
            text: item.body,
            className: "max-h-64 overflow-y-auto text-xs leading-snug text-muted-foreground"
          }
        ),
        /* @__PURE__ */ jsx3(
          ActionButtons,
          {
            actions: itemActions(item) ?? [],
            openTab,
            onAction: onClose
          }
        ),
        /* @__PURE__ */ jsx3(
          "button",
          {
            type: "button",
            className: "self-start text-xs text-muted-foreground hover:text-foreground hover:underline",
            onClick: onView,
            children: labels.view
          }
        )
      ]
    }
  );
}
function AlertToaster({
  store,
  viewId
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const client = usePluginApi();
  const api = useMemo2(() => createAlertsApi(client), [client]);
  const { values } = useSettings("user");
  const level = useRef("warning");
  level.current = values.popups ?? "warning";
  useEffect(
    () => store.onItem((item, isNew) => {
      if (!isNew || level.current === "off") return;
      if (itemDisplay(item) === "popup") {
        const markRead = () => {
          void api.setRead([item.id], true).catch(() => {
          });
        };
        toast.custom(
          (id) => /* @__PURE__ */ jsx3(
            AnnouncementCard,
            {
              item,
              labels: {
                close: t("inbox.close"),
                view: t("inbox.viewInInbox")
              },
              openTab: tabs.openSingletonTab,
              onClose: () => {
                markRead();
                toast.dismiss(id);
              },
              onView: () => {
                toast.dismiss(id);
                tabs.openRailView(viewId);
              }
            }
          ),
          { id: `alert-${item.id}`, duration: Infinity }
        );
        return;
      }
      if (!shouldPopUp(item, level.current)) return;
      const show = item.severity === "critical" ? toast.error : item.severity === "warning" ? toast.warning : item.severity === "success" ? toast.success : toast.info;
      show(item.title, {
        description: item.body ? item.body.slice(0, 200) : void 0,
        action: {
          label: t("inbox.view"),
          onClick: () => tabs.openRailView(viewId)
        }
      });
    }),
    [api, store, t, tabs, viewId]
  );
  return null;
}

// src/frontend/AlertsView.tsx
import { useEffect as useEffect6, useMemo as useMemo4, useState as useState5 } from "react";
import { usePluginApi as usePluginApi3, useTranslation as useTranslation7 } from "@termix-ssh/plugin-sdk/frontend";
import { Button as Button4, TabStrip } from "@termix-ssh/plugin-sdk/ui";

// src/frontend/AlertSettings.tsx
import {
  useSettings as useSettings2,
  usePluginId,
  useTabs as useTabs2
} from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx4 } from "react/jsx-runtime";
function rowActionProps(always, actions) {
  return always ? {
    children: /* @__PURE__ */ jsx4(
      "div",
      {
        onClick: (e) => e.stopPropagation(),
        className: "flex flex-wrap items-center gap-[1.75px] border-t border-border/30 pt-[3.5px]",
        children: actions
      }
    )
  } : { actions };
}
function useAlwaysShowActions() {
  return useSettings2("user").values.alwaysShowActions === true;
}
function useOpenSettingsPage() {
  const tabs = useTabs2();
  const pluginId = usePluginId();
  return () => tabs.openSingletonTab("settings", {
    data: { section: `plugin:${pluginId}` }
  });
}

// src/frontend/ChannelsView.tsx
import { useCallback, useEffect as useEffect3, useState as useState2 } from "react";
import { toast as toast3 } from "sonner";
import { useTranslation as useTranslation3 } from "@termix-ssh/plugin-sdk/frontend";
import {
  Switch as Switch2,
  useConfirm,
  AddButton,
  EmptyState,
  ListBadge,
  ListRow,
  ListRowAction,
  PanelList,
  LoadingState,
  ToolbarBand
} from "@termix-ssh/plugin-sdk/ui";

// src/frontend/ChannelDialog.tsx
import { useEffect as useEffect2, useState } from "react";
import { toast as toast2 } from "sonner";
import { useTranslation as useTranslation2 } from "@termix-ssh/plugin-sdk/frontend";
import {
  Input,
  PasswordInput,
  Switch,
  Textarea,
  cn as cn3,
  InlineView,
  FormFooter
} from "@termix-ssh/plugin-sdk/ui";

// src/frontend/channel-config.ts
var EMPTY = {
  name: "",
  type: "webhook",
  url: "",
  method: "POST",
  headers: "",
  bodyTemplate: "",
  topic: "",
  token: "",
  chatId: "",
  userKey: "",
  roomId: "",
  username: "",
  avatarUrl: "",
  to: "",
  allowPrivateNetwork: false,
  mobile: {}
};
var str = (value) => typeof value === "string" ? value : "";
function draftFrom(channel) {
  const config = channel.config;
  const headers = config.headers && typeof config.headers === "object" ? Object.entries(config.headers).map(([key, value]) => `${key}: ${String(value)}`).join("\n") : "";
  return {
    ...EMPTY,
    name: channel.name,
    type: channel.type,
    url: str(config.url) || (channel.type === "ntfy" ? "https://ntfy.sh" : ""),
    method: config.method === "PUT" ? "PUT" : "POST",
    headers,
    bodyTemplate: str(config.bodyTemplate),
    topic: str(config.topic),
    token: str(config.token),
    chatId: str(config.chatId),
    userKey: str(config.userKey),
    roomId: str(config.roomId),
    username: str(config.username),
    avatarUrl: str(config.avatar_url),
    to: str(config.to),
    allowPrivateNetwork: config.allowPrivateNetwork === true,
    mobile: channel.type === "mobile" ? { ...config } : {}
  };
}
function parseHeaders(text) {
  const headers = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (key) headers[key] = value;
  }
  return headers;
}
function configFrom(draft) {
  const privateNetwork = draft.allowPrivateNetwork ? { allowPrivateNetwork: true } : {};
  switch (draft.type) {
    case "webhook": {
      const headers = parseHeaders(draft.headers);
      return {
        url: draft.url.trim(),
        method: draft.method,
        ...Object.keys(headers).length ? { headers } : {},
        ...draft.bodyTemplate.trim() ? { bodyTemplate: draft.bodyTemplate.trim() } : {},
        ...privateNetwork
      };
    }
    case "ntfy":
      return {
        url: draft.url.trim(),
        topic: draft.topic.trim(),
        ...draft.token.trim() ? { token: draft.token.trim() } : {},
        ...privateNetwork
      };
    case "discord":
      return {
        url: draft.url.trim(),
        ...draft.username.trim() ? { username: draft.username.trim() } : {},
        ...draft.avatarUrl.trim() ? { avatar_url: draft.avatarUrl.trim() } : {}
      };
    case "telegram":
      return { token: draft.token.trim(), chatId: draft.chatId.trim() };
    case "slack":
    case "teams":
      return { url: draft.url.trim() };
    case "gotify":
      return {
        url: draft.url.trim(),
        ...draft.token.trim() ? { token: draft.token.trim() } : {},
        ...privateNetwork
      };
    case "pushover":
      return {
        ...draft.token.trim() ? { token: draft.token.trim() } : {},
        ...draft.userKey.trim() ? { userKey: draft.userKey.trim() } : {}
      };
    case "matrix":
      return {
        url: draft.url.trim(),
        roomId: draft.roomId.trim(),
        ...draft.token.trim() ? { token: draft.token.trim() } : {},
        ...privateNetwork
      };
    case "email":
      return { to: draft.to.trim() };
    case "mobile":
      return { ...draft.mobile };
  }
}

// src/frontend/ChannelDialog.tsx
import { Fragment, jsx as jsx5, jsxs as jsxs3 } from "react/jsx-runtime";
function Field({
  label,
  hint,
  children
}) {
  return /* @__PURE__ */ jsxs3("div", { className: "flex flex-col gap-1", children: [
    /* @__PURE__ */ jsx5("label", { className: "text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: label }),
    children,
    hint && /* @__PURE__ */ jsx5("span", { className: "text-[10px] text-muted-foreground", children: hint })
  ] });
}
function ChannelDialog({
  api,
  open,
  channelId,
  emailAvailable,
  onOpenChange,
  onSaved
}) {
  const { t } = useTranslation2();
  const [draft, setDraft] = useState(EMPTY);
  const [saved, setSaved] = useState({
    fields: [],
    urlHint: ""
  });
  const [savedType, setSavedType] = useState(null);
  const [saving, setSaving] = useState(false);
  const keep = (field, fallback) => saved.fields.includes(field) && draft.type === savedType ? field === "url" && saved.urlHint ? t("channels.savedUrl", { origin: saved.urlHint }) : t("channels.savedKeep") : fallback;
  useEffect2(() => {
    if (!open) return;
    if (channelId === null) {
      setDraft(EMPTY);
      setSaved({ fields: [], urlHint: "" });
      setSavedType(null);
      return;
    }
    api.channel(channelId).then((channel) => {
      setDraft(draftFrom(channel));
      setSaved({
        fields: channel.saved ?? [],
        urlHint: channel.hints?.url ?? ""
      });
      setSavedType(channel.type);
    }).catch(
      (error) => toast2.error(error instanceof Error ? error.message : String(error))
    );
  }, [api, channelId, open]);
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const pickType = (type) => setDraft((current) => ({
    ...current,
    type,
    url: type === "ntfy" && !current.url ? "https://ntfy.sh" : type !== "ntfy" && current.url === "https://ntfy.sh" ? "" : current.url
  }));
  const save = async () => {
    if (!draft.name.trim()) {
      toast2.error(t("channels.nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const input = {
        name: draft.name.trim(),
        type: draft.type,
        config: configFrom(draft)
      };
      if (channelId === null) await api.createChannel(input);
      else await api.updateChannel(channelId, input);
      onSaved();
    } catch (error) {
      toast2.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  const canReachPrivate = draft.type === "webhook" || draft.type === "ntfy" || draft.type === "gotify" || draft.type === "matrix";
  return /* @__PURE__ */ jsx5(
    InlineView,
    {
      open,
      onOpenChange,
      title: channelId === null ? t("channels.add") : t("channels.edit"),
      footer: /* @__PURE__ */ jsx5(
        FormFooter,
        {
          onCancel: () => onOpenChange(false),
          cancelLabel: t("actions.cancel"),
          onSave: () => void save(),
          saveLabel: t("actions.save"),
          saving
        }
      ),
      children: /* @__PURE__ */ jsxs3("div", { className: "flex flex-col gap-3 py-2", children: [
        /* @__PURE__ */ jsx5(Field, { label: t("channels.name"), children: /* @__PURE__ */ jsx5(
          Input,
          {
            value: draft.name,
            onChange: (event) => set("name", event.target.value),
            className: "text-sm"
          }
        ) }),
        draft.type === "mobile" ? /* @__PURE__ */ jsxs3(Field, { label: t("channels.type"), children: [
          /* @__PURE__ */ jsx5("span", { className: "text-sm", children: t("channels.types.mobile") }),
          /* @__PURE__ */ jsx5("span", { className: "text-[10px] text-muted-foreground", children: t("channels.mobileHint") })
        ] }) : /* @__PURE__ */ jsxs3(Field, { label: t("channels.type"), children: [
          /* @__PURE__ */ jsx5("div", { className: "flex flex-wrap gap-2", children: CREATABLE_CHANNEL_TYPES.map((type) => {
            const disabled = type === "email" && !emailAvailable;
            return /* @__PURE__ */ jsx5(
              "button",
              {
                type: "button",
                disabled,
                title: disabled ? t("channels.emailUnavailable") : void 0,
                onClick: () => pickType(type),
                className: cn3(
                  "px-3 py-1 text-xs font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
                  draft.type === type ? "border-accent-brand/40 bg-accent-brand/10 text-accent-brand" : "border-border text-muted-foreground hover:border-accent-brand/30"
                ),
                children: t(`channels.types.${type}`)
              },
              type
            );
          }) }),
          draft.type === "email" && !emailAvailable && /* @__PURE__ */ jsx5("span", { className: "text-[10px] text-destructive", children: t("channels.emailUnavailable") })
        ] }),
        draft.type === "webhook" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.webhookUrl"),
              hint: t("channels.webhookHint"),
              children: /* @__PURE__ */ jsx5(
                Input,
                {
                  value: draft.url,
                  onChange: (event) => set("url", event.target.value),
                  placeholder: keep("url", "https://example.com/webhook"),
                  className: "text-sm font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(Field, { label: t("channels.method"), children: /* @__PURE__ */ jsx5("div", { className: "flex gap-2", children: ["POST", "PUT"].map((method) => /* @__PURE__ */ jsx5(
            "button",
            {
              type: "button",
              onClick: () => set("method", method),
              className: cn3(
                "px-3 py-1 text-xs font-mono border transition-colors",
                draft.method === method ? "border-accent-brand/40 bg-accent-brand/10 text-accent-brand" : "border-border text-muted-foreground"
              ),
              children: method
            },
            method
          )) }) }),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.headers"),
              hint: t("channels.headersHint"),
              children: /* @__PURE__ */ jsx5(
                Textarea,
                {
                  value: draft.headers,
                  onChange: (event) => set("headers", event.target.value),
                  placeholder: "Authorization: Bearer ...",
                  rows: 3,
                  className: "text-xs font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.bodyTemplate"),
              hint: t("channels.bodyTemplateHint"),
              children: /* @__PURE__ */ jsx5(
                Textarea,
                {
                  value: draft.bodyTemplate,
                  onChange: (event) => set("bodyTemplate", event.target.value),
                  placeholder: '{"text": "{{title}}: {{message}}"}',
                  rows: 5,
                  className: "text-xs font-mono"
                }
              )
            }
          )
        ] }),
        draft.type === "telegram" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.telegramToken"),
              hint: t("channels.telegramTokenHint"),
              children: /* @__PURE__ */ jsx5(
                PasswordInput,
                {
                  value: draft.token,
                  onChange: (event) => set("token", event.target.value),
                  placeholder: keep("token", "123456:ABC..."),
                  className: "h-8 pr-8 text-sm font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.telegramChat"),
              hint: t("channels.telegramChatHint"),
              children: /* @__PURE__ */ jsx5(
                Input,
                {
                  value: draft.chatId,
                  onChange: (event) => set("chatId", event.target.value),
                  placeholder: "-1001234567890",
                  className: "text-sm font-mono"
                }
              )
            }
          )
        ] }),
        draft.type === "ntfy" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(Field, { label: t("channels.ntfyServer"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.url,
              onChange: (event) => set("url", event.target.value),
              placeholder: "https://ntfy.sh",
              className: "text-sm font-mono"
            }
          ) }),
          /* @__PURE__ */ jsx5(Field, { label: t("channels.ntfyTopic"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.topic,
              onChange: (event) => set("topic", event.target.value),
              placeholder: "my-alerts",
              className: "text-sm font-mono"
            }
          ) }),
          /* @__PURE__ */ jsx5(Field, { label: t("channels.ntfyToken"), children: /* @__PURE__ */ jsx5(
            PasswordInput,
            {
              value: draft.token,
              onChange: (event) => set("token", event.target.value),
              placeholder: keep("token", "tk_..."),
              className: "h-8 pr-8 text-sm font-mono"
            }
          ) })
        ] }),
        draft.type === "discord" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.discordUrl"),
              hint: t("channels.discordHint"),
              children: /* @__PURE__ */ jsx5(
                Input,
                {
                  value: draft.url,
                  onChange: (event) => set("url", event.target.value),
                  placeholder: keep(
                    "url",
                    "https://discord.com/api/webhooks/..."
                  ),
                  className: "text-sm font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(Field, { label: t("channels.discordUsername"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.username,
              onChange: (event) => set("username", event.target.value),
              placeholder: "Termix",
              className: "text-sm"
            }
          ) }),
          /* @__PURE__ */ jsx5(Field, { label: t("channels.discordAvatar"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.avatarUrl,
              onChange: (event) => set("avatarUrl", event.target.value),
              placeholder: "https://example.com/avatar.png",
              className: "text-sm font-mono"
            }
          ) })
        ] }),
        (draft.type === "slack" || draft.type === "teams") && /* @__PURE__ */ jsx5(
          Field,
          {
            label: t(`channels.${draft.type}Url`),
            hint: t(`channels.${draft.type}Hint`),
            children: /* @__PURE__ */ jsx5(
              Input,
              {
                value: draft.url,
                onChange: (event) => set("url", event.target.value),
                placeholder: keep(
                  "url",
                  draft.type === "slack" ? "https://hooks.slack.com/services/..." : "https://...logic.azure.com/workflows/..."
                ),
                className: "text-sm font-mono"
              }
            )
          }
        ),
        draft.type === "gotify" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(Field, { label: t("channels.gotifyServer"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.url,
              onChange: (event) => set("url", event.target.value),
              placeholder: "https://gotify.example.com",
              className: "text-sm font-mono"
            }
          ) }),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.gotifyToken"),
              hint: t("channels.gotifyTokenHint"),
              children: /* @__PURE__ */ jsx5(
                PasswordInput,
                {
                  value: draft.token,
                  onChange: (event) => set("token", event.target.value),
                  placeholder: keep("token", "A..."),
                  className: "h-8 pr-8 text-sm font-mono"
                }
              )
            }
          )
        ] }),
        draft.type === "pushover" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.pushoverToken"),
              hint: t("channels.pushoverTokenHint"),
              children: /* @__PURE__ */ jsx5(
                PasswordInput,
                {
                  value: draft.token,
                  onChange: (event) => set("token", event.target.value),
                  placeholder: keep("token", "azGDORePK8gMaC0QOYAMyEEuzJnyUi"),
                  className: "h-8 pr-8 text-sm font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.pushoverUser"),
              hint: t("channels.pushoverUserHint"),
              children: /* @__PURE__ */ jsx5(
                PasswordInput,
                {
                  value: draft.userKey,
                  onChange: (event) => set("userKey", event.target.value),
                  placeholder: keep("userKey", "uQiRzpo4DXghDmr9QzzfQu27cmVRsG"),
                  className: "h-8 pr-8 text-sm font-mono"
                }
              )
            }
          )
        ] }),
        draft.type === "matrix" && /* @__PURE__ */ jsxs3(Fragment, { children: [
          /* @__PURE__ */ jsx5(Field, { label: t("channels.matrixServer"), children: /* @__PURE__ */ jsx5(
            Input,
            {
              value: draft.url,
              onChange: (event) => set("url", event.target.value),
              placeholder: "https://matrix.org",
              className: "text-sm font-mono"
            }
          ) }),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.matrixRoom"),
              hint: t("channels.matrixRoomHint"),
              children: /* @__PURE__ */ jsx5(
                Input,
                {
                  value: draft.roomId,
                  onChange: (event) => set("roomId", event.target.value),
                  placeholder: "!abcdef:matrix.org",
                  className: "text-sm font-mono"
                }
              )
            }
          ),
          /* @__PURE__ */ jsx5(
            Field,
            {
              label: t("channels.matrixToken"),
              hint: t("channels.matrixTokenHint"),
              children: /* @__PURE__ */ jsx5(
                PasswordInput,
                {
                  value: draft.token,
                  onChange: (event) => set("token", event.target.value),
                  placeholder: keep("token", "syt_..."),
                  className: "h-8 pr-8 text-sm font-mono"
                }
              )
            }
          )
        ] }),
        draft.type === "email" && /* @__PURE__ */ jsx5(Field, { label: t("channels.emailTo"), hint: t("channels.emailHint"), children: /* @__PURE__ */ jsx5(
          Input,
          {
            value: draft.to,
            onChange: (event) => set("to", event.target.value),
            placeholder: "ops@example.com",
            className: "text-sm"
          }
        ) }),
        canReachPrivate && /* @__PURE__ */ jsxs3("div", { className: "flex items-start justify-between gap-3", children: [
          /* @__PURE__ */ jsxs3("div", { className: "flex flex-col", children: [
            /* @__PURE__ */ jsx5("span", { className: "text-xs font-medium", children: t("channels.privateNetwork") }),
            /* @__PURE__ */ jsx5("span", { className: "text-[10px] text-muted-foreground", children: t("channels.privateNetworkHint") })
          ] }),
          /* @__PURE__ */ jsx5(
            Switch,
            {
              checked: draft.allowPrivateNetwork,
              onCheckedChange: (checked) => set("allowPrivateNetwork", checked)
            }
          )
        ] })
      ] })
    }
  );
}

// src/frontend/ChannelsView.tsx
import { Fragment as Fragment2, jsx as jsx6, jsxs as jsxs4 } from "react/jsx-runtime";
function ChannelsView({
  api,
  onChanged
}) {
  const { t } = useTranslation3();
  const alwaysShowActions = useAlwaysShowActions();
  const confirm = useConfirm();
  const [channels, setChannels] = useState2([]);
  const [loading, setLoading] = useState2(true);
  const [emailAvailable, setEmailAvailable] = useState2(false);
  const [dialogOpen, setDialogOpen] = useState2(false);
  const [editingId, setEditingId] = useState2(null);
  const [testing, setTesting] = useState2(null);
  const load = useCallback(async () => {
    try {
      const [list, meta] = await Promise.all([api.channels(), api.meta()]);
      setChannels(list);
      setEmailAvailable(meta.emailAvailable);
    } catch (error) {
      toast3.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect3(() => {
    void load();
  }, [load]);
  const test = async (channel) => {
    setTesting(channel.id);
    try {
      await api.testChannel(channel.id);
      toast3.success(t("channels.testSent"));
    } catch (error) {
      toast3.error(
        t("channels.testFailed", {
          error: error instanceof Error ? error.message : String(error)
        })
      );
    } finally {
      setTesting(null);
    }
  };
  const toggle = async (channel, enabled) => {
    try {
      await api.updateChannel(channel.id, { enabled });
      setChannels(
        (current) => current.map(
          (entry) => entry.id === channel.id ? { ...entry, enabled } : entry
        )
      );
    } catch (error) {
      toast3.error(error instanceof Error ? error.message : String(error));
    }
  };
  const remove = (channel) => {
    void confirm({
      title: t("channels.deleteConfirm", { name: channel.name }),
      confirmLabel: t("actions.delete"),
      cancelLabel: t("actions.cancel")
    }).then((ok) => {
      if (ok)
        void (async () => {
          try {
            await api.deleteChannel(channel.id);
            toast3.success(t("channels.deleted"));
            await load();
            onChanged?.();
          } catch (error) {
            toast3.error(error instanceof Error ? error.message : String(error));
          }
        })();
      return ok;
    });
  };
  return /* @__PURE__ */ jsxs4("div", { className: "flex min-h-0 flex-1 flex-col", children: [
    /* @__PURE__ */ jsxs4(ToolbarBand, { children: [
      /* @__PURE__ */ jsx6("p", { className: "min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground", children: t("channels.intro") }),
      /* @__PURE__ */ jsx6(
        AddButton,
        {
          label: t("channels.add"),
          onClick: () => {
            setEditingId(null);
            setDialogOpen(true);
          }
        }
      )
    ] }),
    /* @__PURE__ */ jsx6(
      PanelList,
      {
        empty: loading ? /* @__PURE__ */ jsx6(LoadingState, {}) : /* @__PURE__ */ jsx6(EmptyState, { icon: Radio, title: t("channels.empty") }),
        children: !loading && channels.map((channel, index) => /* @__PURE__ */ jsx6(
          ListRow,
          {
            stripe: index,
            tone: !channel.usable ? "destructive" : channel.enabled ? "brand" : "muted",
            dimmed: !channel.enabled,
            title: channel.name,
            onClick: () => {
              setEditingId(channel.id);
              setDialogOpen(true);
            },
            badges: /* @__PURE__ */ jsxs4(Fragment2, { children: [
              !channel.usable && /* @__PURE__ */ jsxs4(ListBadge, { tone: "destructive", children: [
                /* @__PURE__ */ jsx6(TriangleExclamationPoint, {}),
                t("channels.needsSave")
              ] }),
              /* @__PURE__ */ jsx6(ListBadge, { className: "ml-auto", children: t(`channels.types.${channel.type}`) })
            ] }),
            trailing: /* @__PURE__ */ jsx6("span", { onClick: (e) => e.stopPropagation(), children: /* @__PURE__ */ jsx6(
              Switch2,
              {
                checked: channel.enabled,
                onCheckedChange: (checked) => void toggle(channel, checked),
                "aria-label": t("channels.enabled")
              }
            ) }),
            ...rowActionProps(
              alwaysShowActions,
              /* @__PURE__ */ jsxs4(Fragment2, { children: [
                /* @__PURE__ */ jsx6(
                  ListRowAction,
                  {
                    label: t("channels.test"),
                    tone: "brand",
                    disabled: testing === channel.id,
                    onClick: () => void test(channel),
                    children: testing === channel.id ? /* @__PURE__ */ jsx6(LoaderCircle, { className: "animate-spin" }) : /* @__PURE__ */ jsx6(Send, {})
                  }
                ),
                /* @__PURE__ */ jsx6(
                  ListRowAction,
                  {
                    label: t("channels.edit"),
                    onClick: () => {
                      setEditingId(channel.id);
                      setDialogOpen(true);
                    },
                    children: /* @__PURE__ */ jsx6(Pencil, {})
                  }
                ),
                /* @__PURE__ */ jsx6(
                  ListRowAction,
                  {
                    label: t("actions.delete"),
                    tone: "destructive",
                    onClick: () => remove(channel),
                    children: /* @__PURE__ */ jsx6(Trash, {})
                  }
                )
              ] })
            )
          },
          channel.id
        ))
      }
    ),
    /* @__PURE__ */ jsx6(
      ChannelDialog,
      {
        api,
        open: dialogOpen,
        channelId: editingId,
        emailAvailable,
        onOpenChange: setDialogOpen,
        onSaved: () => {
          setDialogOpen(false);
          void load();
          onChanged?.();
        }
      }
    )
  ] });
}

// src/frontend/InboxView.tsx
import { useCallback as useCallback2, useEffect as useEffect4, useMemo as useMemo3, useState as useState3 } from "react";
import { toast as toast4 } from "sonner";
import {
  usePluginApi as usePluginApi2,
  useTabs as useTabs4,
  useTranslation as useTranslation5
} from "@termix-ssh/plugin-sdk/frontend";
import {
  Button as Button3,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  PanelSearch,
  cn as cn5,
  useConfirm as useConfirm2,
  EmptyState as EmptyState2,
  Segmented,
  LoadingState as LoadingState2
} from "@termix-ssh/plugin-sdk/ui";

// src/frontend/AlertList.tsx
import { useTabs as useTabs3, useTranslation as useTranslation4 } from "@termix-ssh/plugin-sdk/frontend";
import {
  ListBadge as ListBadge2,
  ListRow as ListRow2,
  ListRowAction as ListRowAction2,
  cn as cn4
} from "@termix-ssh/plugin-sdk/ui";

// src/frontend/format.ts
function timeAgo(iso, language) {
  const normalized = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(" ", "T")}Z`;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.round((ms - Date.now()) / 1e3);
  const format = new Intl.RelativeTimeFormat(language || "en", {
    numeric: "auto"
  });
  const abs = Math.abs(seconds);
  if (abs < 60) return format.format(seconds, "second");
  if (abs < 3600) return format.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return format.format(Math.round(seconds / 3600), "hour");
  return format.format(Math.round(seconds / 86400), "day");
}
function sourceLabel(source, t) {
  if (source === ANNOUNCEMENT_SOURCE) return t("inbox.sourceTermix");
  return source.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

// src/frontend/AlertList.tsx
import { Fragment as Fragment3, jsx as jsx7, jsxs as jsxs5 } from "react/jsx-runtime";
var SEVERITY_ICON = {
  info: Info,
  success: CircleCheck,
  warning: TriangleExclamationPoint,
  critical: OctagonExclamationPoint
};
var SEVERITY_CLASS = {
  info: "text-muted-foreground",
  success: "text-green-500",
  warning: "text-warning",
  critical: "text-destructive"
};
var SEVERITY_TONE = {
  info: "muted",
  success: "success",
  warning: "warning",
  critical: "destructive"
};
function SeverityIcon({
  severity,
  className
}) {
  const Icon2 = SEVERITY_ICON[severity];
  return /* @__PURE__ */ jsx7(Icon2, { className: cn4(SEVERITY_CLASS[severity], className) });
}
function AlertList({
  items,
  compact = false,
  onOpen,
  onToggleRead,
  onDelete
}) {
  const { t, language } = useTranslation4();
  const tabs = useTabs3();
  const alwaysShowActions = useAlwaysShowActions();
  const rowActions = (item) => {
    const unread = !item.readAt;
    return /* @__PURE__ */ jsxs5(Fragment3, { children: [
      /* @__PURE__ */ jsx7(
        ListRowAction2,
        {
          label: unread ? t("inbox.markRead") : t("inbox.markUnread"),
          onClick: () => onToggleRead(item),
          children: unread ? /* @__PURE__ */ jsx7(MailOpen, {}) : /* @__PURE__ */ jsx7(Mail, {})
        }
      ),
      /* @__PURE__ */ jsx7(
        ListRowAction2,
        {
          label: t("inbox.delete"),
          tone: "destructive",
          onClick: () => onDelete(item),
          children: /* @__PURE__ */ jsx7(Trash, {})
        }
      )
    ] });
  };
  return /* @__PURE__ */ jsx7("div", { className: "flex flex-col", children: items.map((item, index) => {
    const unread = !item.readAt;
    const failed = (item.deliveries ?? []).filter((entry) => !entry.ok);
    const actions = itemActions(item);
    const announcement = item.source === ANNOUNCEMENT_SOURCE;
    const actionText = typeof item.context?.actionText === "string" ? item.context.actionText : t("inbox.openLink");
    return /* @__PURE__ */ jsxs5(
      ListRow2,
      {
        stripe: index,
        tone: SEVERITY_TONE[item.severity],
        className: unread ? "bg-accent-brand/5" : void 0,
        icon: /* @__PURE__ */ jsx7(SeverityIcon, { severity: item.severity }),
        title: /* @__PURE__ */ jsx7("span", { className: unread ? "font-bold" : "font-medium", children: item.title }),
        badges: unread ? /* @__PURE__ */ jsx7(ListBadge2, { tone: "brand", className: "ml-auto", children: t("inbox.unread") }) : void 0,
        onClick: () => onOpen(item),
        meta: /* @__PURE__ */ jsxs5("span", { className: "flex flex-wrap items-center gap-x-2 gap-y-0.5", children: [
          /* @__PURE__ */ jsx7("span", { title: item.category, children: sourceLabel(item.source, t) }),
          /* @__PURE__ */ jsx7("span", { children: timeAgo(item.createdAt, language) }),
          failed.length > 0 && /* @__PURE__ */ jsx7(
            "span",
            {
              className: "text-destructive",
              title: failed.map((entry) => `${entry.name}: ${entry.error ?? ""}`).join("\n"),
              children: t("inbox.deliveryFailed", { count: failed.length })
            }
          ),
          item.link?.url && !actions && /* @__PURE__ */ jsxs5(
            "a",
            {
              href: item.link.url,
              target: "_blank",
              rel: "noopener noreferrer",
              className: "inline-flex items-center gap-1 text-accent-brand hover:underline",
              onClick: (event) => event.stopPropagation(),
              children: [
                actionText,
                /* @__PURE__ */ jsx7(ExternalLink, { className: "size-3" })
              ]
            }
          )
        ] }),
        actions: alwaysShowActions ? void 0 : rowActions(item),
        children: [
          item.body && (announcement ? /* @__PURE__ */ jsx7(
            Markdown,
            {
              text: item.body,
              className: cn4(
                "text-xs leading-snug text-muted-foreground",
                compact && "line-clamp-3"
              )
            }
          ) : /* @__PURE__ */ jsx7(
            "span",
            {
              className: cn4(
                "whitespace-pre-wrap break-words text-xs leading-snug text-muted-foreground",
                compact && "line-clamp-2"
              ),
              children: item.body
            }
          )),
          actions && actions.length > 0 && /* @__PURE__ */ jsx7(
            ActionButtons,
            {
              actions,
              openTab: tabs.openSingletonTab,
              className: "mt-1.5",
              onAction: () => onOpen(item)
            }
          ),
          alwaysShowActions && /* @__PURE__ */ jsx7(
            "div",
            {
              onClick: (e) => e.stopPropagation(),
              className: "mt-1 flex flex-wrap items-center gap-[1.75px] border-t border-border/30 pt-[3.5px]",
              children: rowActions(item)
            }
          )
        ]
      },
      item.id
    );
  }) });
}

// src/frontend/store.ts
import { useSyncExternalStore } from "react";
function parseServerSentEvents(buffer, onEvent) {
  const blocks2 = buffer.split(/\r?\n\r?\n/);
  const rest = blocks2.pop() ?? "";
  for (const block of blocks2) {
    let event = "message";
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length > 0) onEvent({ event, data: data.join("\n") });
  }
  return rest;
}
function createAlertsStore(deps) {
  const retryMs = deps.retryMs ?? 5e3;
  const pollMs = deps.pollMs ?? 6e4;
  let unread = 0;
  let version = 0;
  const seen = /* @__PURE__ */ new Set();
  const listeners = /* @__PURE__ */ new Set();
  const itemListeners = /* @__PURE__ */ new Set();
  let controller = null;
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const setUnread = (count) => {
    if (count === unread) return;
    unread = Math.max(0, count);
    emit();
  };
  const onItem = (item) => {
    const isNew = !seen.has(item.id);
    seen.add(item.id);
    version++;
    emit();
    for (const listener of itemListeners) listener(item, isNew);
  };
  const wait = (ms, signal) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
  async function run(signal) {
    while (!signal.aborted) {
      try {
        const response = await deps.connect({
          headers: { Accept: "text/event-stream" },
          signal
        });
        if (!response.ok || !response.body) throw new Error("stream failed");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer = parseServerSentEvents(
            buffer + decoder.decode(value, { stream: true }),
            (event) => {
              try {
                const data = JSON.parse(event.data);
                if (event.event === "unread") setUnread(Number(data.count));
                else if (event.event === "item") onItem(data);
              } catch {
              }
            }
          );
        }
      } catch {
      }
      if (signal.aborted) return;
      try {
        setUnread(await deps.loadUnread());
      } catch {
      }
      await wait(retryMs, signal);
    }
  }
  return {
    start() {
      if (controller) return;
      controller = new AbortController();
      const { signal } = controller;
      void run(signal);
      void (async () => {
        while (!signal.aborted) {
          await wait(pollMs, signal);
          if (signal.aborted) return;
          try {
            setUnread(await deps.loadUnread());
          } catch {
          }
        }
      })();
    },
    stop() {
      controller?.abort();
      controller = null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Every alert that arrives while the app is open, and whether it is new. */
    onItem(listener) {
      itemListeners.add(listener);
      return () => {
        itemListeners.delete(listener);
      };
    },
    unread: () => unread,
    /** Bumps whenever an alert arrives, so open lists know to reload. */
    version: () => version,
    setUnread
  };
}
function useUnreadCount(store) {
  return useSyncExternalStore(store.subscribe, store.unread, store.unread);
}
function useAlertsVersion(store) {
  return useSyncExternalStore(store.subscribe, store.version, store.version);
}

// src/frontend/InboxView.tsx
import { Fragment as Fragment4, jsx as jsx8, jsxs as jsxs6 } from "react/jsx-runtime";
var ALL = "__all";
function InboxView({
  store,
  compact = false,
  onOpenAll
}) {
  const { t } = useTranslation5();
  const client = usePluginApi2();
  const api = useMemo3(() => createAlertsApi(client), [client]);
  const tabs = useTabs4();
  const version = useAlertsVersion(store);
  const [items, setItems] = useState3([]);
  const [loading, setLoading] = useState3(true);
  const [hasMore, setHasMore] = useState3(false);
  const [unreadOnly, setUnreadOnly] = useState3(false);
  const [severity, setSeverity] = useState3("");
  const [source, setSource] = useState3("");
  const [sources, setSources] = useState3([]);
  const [query2, setQuery] = useState3("");
  const confirm = useConfirm2();
  const pageSize = compact ? 25 : 50;
  const load = useCallback2(async () => {
    try {
      const result = await api.items({
        unread: unreadOnly,
        severity: severity || void 0,
        source: source || void 0,
        limit: pageSize
      });
      setItems(result.items);
      setHasMore(result.items.length === pageSize);
      store.setUnread(result.unread);
    } catch (error) {
      toast4.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [api, pageSize, severity, source, store, unreadOnly]);
  useEffect4(() => {
    void load();
  }, [load, version]);
  useEffect4(() => {
    if (compact) return;
    api.categories().then(
      (rows) => setSources([...new Set(rows.map((row) => row.source))].sort())
    ).catch(() => {
    });
  }, [api, compact, version]);
  const loadMore = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    try {
      const result = await api.items({
        unread: unreadOnly,
        severity: severity || void 0,
        source: source || void 0,
        limit: pageSize,
        before: last.id
      });
      setItems((current) => [...current, ...result.items]);
      setHasMore(result.items.length === pageSize);
    } catch (error) {
      toast4.error(error instanceof Error ? error.message : String(error));
    }
  };
  const setRead = async (ids, read) => {
    const { count } = await api.setRead(ids, read);
    store.setUnread(count);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    setItems(
      (current) => current.map(
        (item) => ids === "all" || ids.includes(item.id) ? { ...item, readAt: read ? item.readAt ?? now : null } : item
      ).filter((item) => !unreadOnly || !item.readAt)
    );
  };
  const open = (item) => {
    if (!item.readAt) void setRead([item.id], true).catch(() => {
    });
    if (item.link?.tab) tabs.openSingletonTab(item.link.tab);
  };
  const remove = async (item) => {
    const ok = await confirm({
      title: t("inbox.deleteConfirm", { title: item.title }),
      confirmLabel: t("inbox.delete")
    });
    if (!ok) return;
    try {
      await api.remove(item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      store.setUnread((await api.unread()).count);
    } catch (error) {
      toast4.error(error instanceof Error ? error.message : String(error));
    }
  };
  const clearRead = async () => {
    const ok = await confirm({
      title: t("inbox.clearReadConfirm"),
      confirmLabel: t("inbox.delete")
    });
    if (!ok) return;
    try {
      const { removed } = await api.clear(true);
      toast4.success(t("inbox.cleared", { count: removed }));
      await load();
    } catch (error) {
      toast4.error(error instanceof Error ? error.message : String(error));
    }
  };
  const unread = items.some((item) => !item.readAt);
  const q = query2.trim().toLowerCase();
  const shown = q ? items.filter(
    (item) => item.title.toLowerCase().includes(q) || (item.body ?? "").toLowerCase().includes(q) || sourceLabel(item.source, t).toLowerCase().includes(q)
  ) : items;
  return /* @__PURE__ */ jsxs6("div", { className: "flex flex-col flex-1 min-h-0", children: [
    /* @__PURE__ */ jsxs6(
      "div",
      {
        className: cn5(
          "flex flex-wrap items-center gap-1.5 border-b border-border shrink-0",
          compact ? "px-2 py-1.5" : "px-3 py-2"
        ),
        children: [
          /* @__PURE__ */ jsx8(
            Segmented,
            {
              value: unreadOnly ? "unread" : "all",
              onChange: (value) => setUnreadOnly(value === "unread"),
              options: [
                { value: "all", label: t("inbox.filterAll") },
                { value: "unread", label: t("inbox.filterUnread") }
              ]
            }
          ),
          !compact && /* @__PURE__ */ jsxs6(Fragment4, { children: [
            /* @__PURE__ */ jsxs6(
              Select,
              {
                value: severity || ALL,
                onValueChange: (value) => setSeverity(value === ALL ? "" : value),
                children: [
                  /* @__PURE__ */ jsx8(SelectTrigger, { className: "h-8 w-[140px] text-xs", children: /* @__PURE__ */ jsx8(SelectValue, {}) }),
                  /* @__PURE__ */ jsxs6(SelectContent, { children: [
                    /* @__PURE__ */ jsx8(SelectItem, { value: ALL, children: t("inbox.anySeverity") }),
                    SEVERITIES.map((value) => /* @__PURE__ */ jsx8(SelectItem, { value, children: t(`severity.${value}`) }, value))
                  ] })
                ]
              }
            ),
            /* @__PURE__ */ jsxs6(
              Select,
              {
                value: source || ALL,
                onValueChange: (value) => setSource(value === ALL ? "" : value),
                children: [
                  /* @__PURE__ */ jsx8(SelectTrigger, { className: "h-8 w-[160px] text-xs", children: /* @__PURE__ */ jsx8(SelectValue, {}) }),
                  /* @__PURE__ */ jsxs6(SelectContent, { children: [
                    /* @__PURE__ */ jsx8(SelectItem, { value: ALL, children: t("inbox.anySource") }),
                    sources.map((value) => /* @__PURE__ */ jsx8(SelectItem, { value, children: sourceLabel(value, t) }, value))
                  ] })
                ]
              }
            )
          ] }),
          /* @__PURE__ */ jsx8(
            PanelSearch,
            {
              value: query2,
              onChange: setQuery,
              placeholder: t("inbox.search"),
              fill: compact,
              className: compact ? "order-first basis-full" : "ml-auto"
            }
          ),
          /* @__PURE__ */ jsx8(
            Button3,
            {
              variant: "outline",
              size: "icon",
              disabled: !unread,
              title: t("inbox.markAllRead"),
              "aria-label": t("inbox.markAllRead"),
              onClick: () => void setRead("all", true).catch(() => {
              }),
              children: /* @__PURE__ */ jsx8(CheckCheck, { className: "size-4" })
            }
          ),
          !compact && /* @__PURE__ */ jsx8(
            Button3,
            {
              variant: "outline",
              size: "icon",
              title: t("inbox.clearRead"),
              "aria-label": t("inbox.clearRead"),
              onClick: () => void clearRead(),
              children: /* @__PURE__ */ jsx8(Trash, { className: "size-4" })
            }
          ),
          onOpenAll && /* @__PURE__ */ jsx8(
            Button3,
            {
              variant: "outline",
              size: "icon",
              title: t("inbox.openAll"),
              "aria-label": t("inbox.openAll"),
              onClick: onOpenAll,
              children: /* @__PURE__ */ jsx8(Maximize2, { className: "size-4" })
            }
          )
        ]
      }
    ),
    /* @__PURE__ */ jsx8("div", { className: "flex-1 min-h-0 overflow-y-auto", children: loading ? /* @__PURE__ */ jsx8(LoadingState2, {}) : shown.length === 0 ? /* @__PURE__ */ jsx8(
      EmptyState2,
      {
        icon: BellOff,
        title: q ? t("inbox.noMatches") : unreadOnly ? t("inbox.emptyUnread") : t("inbox.empty")
      }
    ) : /* @__PURE__ */ jsxs6(Fragment4, { children: [
      /* @__PURE__ */ jsx8(
        AlertList,
        {
          items: shown,
          compact,
          onOpen: open,
          onToggleRead: (item) => void setRead([item.id], !item.readAt).catch(() => {
          }),
          onDelete: (item) => void remove(item)
        }
      ),
      hasMore && /* @__PURE__ */ jsx8("div", { className: "p-2", children: /* @__PURE__ */ jsx8(
        Button3,
        {
          variant: "ghost",
          size: "sm",
          className: "w-full text-xs",
          onClick: () => void loadMore(),
          children: t("inbox.loadMore")
        }
      ) })
    ] }) })
  ] });
}

// src/frontend/RulesView.tsx
import { useCallback as useCallback3, useEffect as useEffect5, useState as useState4 } from "react";
import { toast as toast5 } from "sonner";
import { useTranslation as useTranslation6 } from "@termix-ssh/plugin-sdk/frontend";
import {
  Checkbox,
  Input as Input2,
  Select as Select2,
  SelectContent as SelectContent2,
  SelectItem as SelectItem2,
  SelectTrigger as SelectTrigger2,
  SelectValue as SelectValue2,
  Switch as Switch3,
  useConfirm as useConfirm3,
  InlineView as InlineView2,
  AddButton as AddButton2,
  EmptyState as EmptyState3,
  FormFooter as FormFooter2,
  ListRow as ListRow3,
  ListRowAction as ListRowAction3,
  PanelList as PanelList2,
  LoadingState as LoadingState3,
  ToolbarBand as ToolbarBand2
} from "@termix-ssh/plugin-sdk/ui";
import { Fragment as Fragment5, jsx as jsx9, jsxs as jsxs7 } from "react/jsx-runtime";
var EMPTY2 = {
  name: "",
  match: "*",
  minSeverity: "warning",
  channelIds: [],
  enabled: true
};
function RulesView({ api }) {
  const { t } = useTranslation6();
  const alwaysShowActions = useAlwaysShowActions();
  const confirm = useConfirm3();
  const [rules, setRules] = useState4([]);
  const [channels, setChannels] = useState4([]);
  const [categories, setCategories] = useState4([]);
  const [loading, setLoading] = useState4(true);
  const [editing, setEditing] = useState4(null);
  const [draft, setDraft] = useState4(EMPTY2);
  const [dialogOpen, setDialogOpen] = useState4(false);
  const [saving, setSaving] = useState4(false);
  const load = useCallback3(async () => {
    try {
      const [ruleList, channelList, categoryList] = await Promise.all([
        api.rules(),
        api.channels(),
        api.categories()
      ]);
      setRules(ruleList);
      setChannels(channelList);
      setCategories([...new Set(categoryList.map((entry) => entry.category))]);
    } catch (error) {
      toast5.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect5(() => {
    void load();
  }, [load]);
  const channelName = (id) => channels.find((channel) => channel.id === id)?.name ?? `#${id}`;
  const openEditor = (rule) => {
    setEditing(rule);
    setDraft(
      rule ? {
        name: rule.name,
        match: rule.match,
        minSeverity: rule.minSeverity,
        channelIds: rule.channelIds,
        enabled: rule.enabled
      } : EMPTY2
    );
    setDialogOpen(true);
  };
  const save = async () => {
    if (!draft.name.trim()) {
      toast5.error(t("rules.nameRequired"));
      return;
    }
    if (draft.channelIds.length === 0) {
      toast5.error(t("rules.channelRequired"));
      return;
    }
    setSaving(true);
    try {
      if (editing) await api.updateRule(editing.id, draft);
      else await api.createRule(draft);
      setDialogOpen(false);
      await load();
    } catch (error) {
      toast5.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  const toggle = async (rule, enabled) => {
    try {
      await api.updateRule(rule.id, {
        name: rule.name,
        match: rule.match,
        minSeverity: rule.minSeverity,
        channelIds: rule.channelIds,
        enabled
      });
      setRules(
        (current) => current.map(
          (entry) => entry.id === rule.id ? { ...entry, enabled } : entry
        )
      );
    } catch (error) {
      toast5.error(error instanceof Error ? error.message : String(error));
    }
  };
  const remove = (rule) => {
    void confirm({
      title: t("rules.deleteConfirm", { name: rule.name }),
      confirmLabel: t("actions.delete"),
      cancelLabel: t("actions.cancel")
    }).then((ok) => {
      if (ok)
        void (async () => {
          try {
            await api.deleteRule(rule.id);
            await load();
          } catch (error) {
            toast5.error(error instanceof Error ? error.message : String(error));
          }
        })();
      return ok;
    });
  };
  const toggleChannel = (id, checked) => setDraft((current) => ({
    ...current,
    channelIds: checked ? [.../* @__PURE__ */ new Set([...current.channelIds, id])] : current.channelIds.filter((entry) => entry !== id)
  }));
  return /* @__PURE__ */ jsxs7("div", { className: "flex min-h-0 flex-1 flex-col", children: [
    /* @__PURE__ */ jsxs7(ToolbarBand2, { children: [
      /* @__PURE__ */ jsx9("p", { className: "min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground", children: t("rules.intro") }),
      /* @__PURE__ */ jsx9(
        AddButton2,
        {
          label: t("rules.add"),
          disabled: channels.length === 0,
          title: channels.length === 0 ? t("rules.needChannel") : t("rules.add"),
          onClick: () => openEditor(null)
        }
      )
    ] }),
    /* @__PURE__ */ jsx9(
      PanelList2,
      {
        empty: loading ? /* @__PURE__ */ jsx9(LoadingState3, {}) : /* @__PURE__ */ jsx9(
          EmptyState3,
          {
            icon: Route,
            title: channels.length === 0 ? t("rules.needChannel") : t("rules.empty")
          }
        ),
        children: !loading && rules.map((rule, index) => /* @__PURE__ */ jsx9(
          ListRow3,
          {
            stripe: index,
            tone: rule.enabled ? "brand" : "muted",
            dimmed: !rule.enabled,
            title: rule.name,
            onClick: () => openEditor(rule),
            meta: t("rules.summary", {
              match: rule.match === "*" ? t("rules.everything") : rule.match,
              severity: t(`severity.${rule.minSeverity}`),
              channels: rule.channelIds.map(channelName).join(", ")
            }),
            trailing: /* @__PURE__ */ jsx9("span", { onClick: (e) => e.stopPropagation(), children: /* @__PURE__ */ jsx9(
              Switch3,
              {
                checked: rule.enabled,
                onCheckedChange: (checked) => void toggle(rule, checked),
                "aria-label": t("rules.enabled")
              }
            ) }),
            ...rowActionProps(
              alwaysShowActions,
              /* @__PURE__ */ jsxs7(Fragment5, { children: [
                /* @__PURE__ */ jsx9(
                  ListRowAction3,
                  {
                    label: t("rules.edit"),
                    onClick: () => openEditor(rule),
                    children: /* @__PURE__ */ jsx9(Pencil, {})
                  }
                ),
                /* @__PURE__ */ jsx9(
                  ListRowAction3,
                  {
                    label: t("actions.delete"),
                    tone: "destructive",
                    onClick: () => remove(rule),
                    children: /* @__PURE__ */ jsx9(Trash, {})
                  }
                )
              ] })
            )
          },
          rule.id
        ))
      }
    ),
    /* @__PURE__ */ jsx9(
      InlineView2,
      {
        open: dialogOpen,
        onOpenChange: setDialogOpen,
        title: editing ? t("rules.edit") : t("rules.add"),
        footer: /* @__PURE__ */ jsx9(
          FormFooter2,
          {
            onCancel: () => setDialogOpen(false),
            cancelLabel: t("actions.cancel"),
            onSave: () => void save(),
            saveLabel: t("actions.save"),
            saving
          }
        ),
        children: /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-3 py-2", children: [
          /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
            /* @__PURE__ */ jsx9("label", { className: "text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("rules.name") }),
            /* @__PURE__ */ jsx9(
              Input2,
              {
                value: draft.name,
                onChange: (event) => setDraft({ ...draft, name: event.target.value }),
                className: "h-8 text-xs"
              }
            )
          ] }),
          /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
            /* @__PURE__ */ jsx9("label", { className: "text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("rules.match") }),
            /* @__PURE__ */ jsx9(
              Input2,
              {
                value: draft.match,
                list: "alerts-rule-categories",
                onChange: (event) => setDraft({ ...draft, match: event.target.value }),
                placeholder: "*",
                className: "h-8 font-mono text-xs"
              }
            ),
            /* @__PURE__ */ jsxs7("datalist", { id: "alerts-rule-categories", children: [
              /* @__PURE__ */ jsx9("option", { value: "*" }),
              categories.map((category) => /* @__PURE__ */ jsx9("option", { value: category }, category))
            ] }),
            /* @__PURE__ */ jsx9("span", { className: "text-[10px] text-muted-foreground", children: t("rules.matchHint") })
          ] }),
          /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
            /* @__PURE__ */ jsx9("label", { className: "text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("rules.minSeverity") }),
            /* @__PURE__ */ jsxs7(
              Select2,
              {
                value: draft.minSeverity,
                onValueChange: (value) => setDraft({ ...draft, minSeverity: value }),
                children: [
                  /* @__PURE__ */ jsx9(SelectTrigger2, { className: "h-8 text-xs", children: /* @__PURE__ */ jsx9(SelectValue2, {}) }),
                  /* @__PURE__ */ jsx9(SelectContent2, { children: SEVERITIES.filter((value) => value !== "success").map(
                    (value) => /* @__PURE__ */ jsx9(SelectItem2, { value, children: t(`severity.${value}`) }, value)
                  ) })
                ]
              }
            )
          ] }),
          /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
            /* @__PURE__ */ jsx9("label", { className: "text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("rules.channels") }),
            /* @__PURE__ */ jsx9("div", { className: "flex max-h-40 flex-col overflow-y-auto border border-border", children: channels.map((channel) => /* @__PURE__ */ jsxs7(
              "label",
              {
                className: "flex cursor-pointer items-center gap-2 border-b border-border/60 px-2.5 py-1.5 text-xs last:border-0 hover:bg-muted/40",
                children: [
                  /* @__PURE__ */ jsx9(
                    Checkbox,
                    {
                      checked: draft.channelIds.includes(channel.id),
                      onCheckedChange: (checked) => toggleChannel(channel.id, checked === true)
                    }
                  ),
                  /* @__PURE__ */ jsx9("span", { className: "truncate", children: channel.name }),
                  /* @__PURE__ */ jsx9("span", { className: "text-[10px] uppercase text-muted-foreground", children: t(`channels.types.${channel.type}`) })
                ]
              },
              channel.id
            )) })
          ] })
        ] })
      }
    )
  ] });
}

// src/frontend/AlertsView.tsx
import { jsx as jsx10, jsxs as jsxs8 } from "react/jsx-runtime";
var SECTIONS = [
  { id: "inbox", icon: Bell, labelKey: "sections.inbox" },
  { id: "channels", icon: Radio, labelKey: "sections.channels" },
  { id: "rules", icon: Route, labelKey: "sections.rules" }
];
function AlertsView({
  store,
  sections
}) {
  const { t } = useTranslation7();
  const client = usePluginApi3();
  const api = useMemo4(() => createAlertsApi(client), [client]);
  const [section, setSection] = useState5(
    () => sections.take() ?? "inbox"
  );
  const openSettingsPage = useOpenSettingsPage();
  useEffect6(
    () => sections.subscribe((requested) => {
      sections.take();
      setSection(requested);
    }),
    [sections]
  );
  return /* @__PURE__ */ jsxs8("div", { className: "flex flex-col flex-1 min-h-0 h-full bg-background", children: [
    /* @__PURE__ */ jsx10("div", { className: "shrink-0 border-b border-border px-1", children: /* @__PURE__ */ jsx10(
      TabStrip,
      {
        tabs: SECTIONS.map(({ id, icon: Icon2, labelKey }) => ({
          id,
          label: t(labelKey),
          icon: /* @__PURE__ */ jsx10(Icon2, { className: "size-3.5" })
        })),
        activeTab: section,
        onTabChange: (id) => setSection(id),
        trailing: /* @__PURE__ */ jsx10(
          Button4,
          {
            variant: "ghost",
            size: "icon-xs",
            title: t("alertSettings.title"),
            "aria-label": t("alertSettings.title"),
            onClick: () => openSettingsPage(),
            children: /* @__PURE__ */ jsx10(SlidersHorizontal, {})
          }
        )
      }
    ) }),
    /* @__PURE__ */ jsxs8("div", { className: "flex flex-col flex-1 min-h-0 overflow-y-auto", children: [
      section === "inbox" && /* @__PURE__ */ jsx10(InboxView, { store }),
      section === "channels" && /* @__PURE__ */ jsx10(ChannelsView, { api }),
      section === "rules" && /* @__PURE__ */ jsx10(RulesView, { api })
    ] })
  ] });
}

// src/frontend/sections.ts
function createSectionRequests() {
  let pending = null;
  const listeners = /* @__PURE__ */ new Set();
  return {
    request(section) {
      pending = section;
      for (const listener of listeners) listener(section);
    },
    take() {
      const section = pending;
      pending = null;
      return section;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

// src/frontend/AlertFeedWidget.tsx
import { useEffect as useEffect7, useState as useState6 } from "react";
import { useTranslation as useTranslation8 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input3, Checkbox as Checkbox2, LoadingState as LoadingState4 } from "@termix-ssh/plugin-sdk/ui";
import { Fragment as Fragment6, jsx as jsx11, jsxs as jsxs9 } from "react/jsx-runtime";
var DEFAULT_ALERT_FEED_CONFIG = {
  maxItems: 10,
  showRead: false
};
function SeverityIcon2({ severity }) {
  if (severity === "critical")
    return /* @__PURE__ */ jsx11(CircleExclamationPoint, { size: 11, className: "shrink-0 text-red-500" });
  if (severity === "warning")
    return /* @__PURE__ */ jsx11(TriangleExclamationPoint, { size: 11, className: "shrink-0 text-warning" });
  if (severity === "success")
    return /* @__PURE__ */ jsx11(CircleCheckBig, { size: 11, className: "shrink-0 text-green-500" });
  return /* @__PURE__ */ jsx11(Info, { size: 11, className: "shrink-0 text-blue-400" });
}
function showsRead(config) {
  return config.showRead ?? config.showAcknowledged ?? false;
}
function createAlertFeedWidget(api, store) {
  function AlertFeedWidget({
    widget,
    config
  }) {
    const { t, language } = useTranslation8();
    const version = useAlertsVersion(store);
    const maxItems = Math.max(1, config.maxItems || 10);
    const showRead = showsRead(config);
    const [items, setItems] = useState6(null);
    useEffect7(() => {
      let cancelled = false;
      api.items({ unread: showRead ? void 0 : true, limit: maxItems }).then((result) => {
        if (!cancelled) setItems(result.items.slice(0, maxItems));
      }).catch(() => {
        if (!cancelled) setItems([]);
      });
      return () => {
        cancelled = true;
      };
    }, [maxItems, showRead, version]);
    const markRead = async (id) => {
      try {
        await api.setRead([id]);
        setItems(
          (prev) => (prev ?? []).flatMap(
            (item) => item.id !== id ? [item] : showRead ? [{ ...item, readAt: (/* @__PURE__ */ new Date()).toISOString() }] : []
          )
        );
      } catch {
      }
    };
    if (items === null) {
      return /* @__PURE__ */ jsx11(LoadingState4, { compact: true, label: t("widget.loading") });
    }
    return /* @__PURE__ */ jsxs9("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
      /* @__PURE__ */ jsxs9("div", { className: "flex items-center gap-1.5 px-2 py-1.5 border-b border-border/50 text-[11px] font-semibold text-muted-foreground", children: [
        /* @__PURE__ */ jsx11(Bell, { size: 11 }),
        /* @__PURE__ */ jsx11("span", { className: "truncate", children: widget.title || t("widget.name") })
      ] }),
      items.length === 0 ? /* @__PURE__ */ jsxs9("div", { className: "flex flex-1 flex-col items-center justify-center gap-2", children: [
        /* @__PURE__ */ jsx11(CircleCheckBig, { size: 20, className: "text-green-500" }),
        /* @__PURE__ */ jsx11("span", { className: "text-xs text-muted-foreground", children: t("widget.allClear") })
      ] }) : /* @__PURE__ */ jsx11("div", { className: "flex-1 overflow-auto", children: items.map((item) => /* @__PURE__ */ jsxs9(
        "div",
        {
          className: `flex items-start gap-2 px-2 py-1.5 border-b border-border/30 ${item.readAt ? "opacity-50" : ""}`,
          children: [
            /* @__PURE__ */ jsx11(SeverityIcon2, { severity: item.severity }),
            /* @__PURE__ */ jsxs9("div", { className: "flex flex-col min-w-0 flex-1", children: [
              /* @__PURE__ */ jsx11("span", { className: "text-[10px] font-semibold text-foreground truncate", children: item.title }),
              /* @__PURE__ */ jsx11("span", { className: "text-[9px] text-muted-foreground truncate", children: timeAgo(item.createdAt, language) })
            ] }),
            !item.readAt && /* @__PURE__ */ jsx11(
              "button",
              {
                type: "button",
                title: t("inbox.markRead"),
                onClick: () => void markRead(item.id),
                className: "shrink-0 p-0.5 text-muted-foreground hover:text-foreground",
                children: /* @__PURE__ */ jsx11(Check, { size: 11 })
              }
            )
          ]
        },
        item.id
      )) })
    ] });
  }
  return AlertFeedWidget;
}
function AlertFeedEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation8();
  return /* @__PURE__ */ jsxs9("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs9("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx11("label", { className: "text-xs font-medium text-muted-foreground", children: t("widget.maxItems") }),
      /* @__PURE__ */ jsx11(
        Input3,
        {
          type: "number",
          min: 1,
          max: 50,
          value: config.maxItems,
          onChange: (e) => onChange({
            ...config,
            maxItems: Math.min(50, Math.max(1, Number(e.target.value)))
          }),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs9("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx11(
        Checkbox2,
        {
          checked: showsRead(config),
          onCheckedChange: (checked) => onChange({
            ...config,
            showRead: checked === true,
            showAcknowledged: void 0
          })
        }
      ),
      t("widget.showRead")
    ] })
  ] });
}
function AlertFeedLabel({ part }) {
  const { t } = useTranslation8();
  return /* @__PURE__ */ jsx11(Fragment6, { children: t(part === "name" ? "widget.name" : "widget.description") });
}

// src/frontend/index.tsx
import { jsx as jsx12 } from "react/jsx-runtime";
var GRID_SIZE = 30;
var VIEW_ID = "alerts";
function activate(app) {
  const store = createAlertsStore({
    connect: (init) => app.fetch("/stream", init),
    loadUnread: async () => (await app.api.get("/unread")).data.count
  });
  const sections = createSectionRequests();
  if (!app.guest) {
    void app.hasPermission("use").then((allowed) => {
      if (allowed) store.start();
    });
  }
  app.onDispose(() => store.stop());
  const openTab = () => app.tabs.openSingletonTab(VIEW_ID);
  function Panel({ active }) {
    if (!active) return null;
    return /* @__PURE__ */ jsx12(InboxView, { store, compact: true, onOpenAll: openTab });
  }
  function InboxCard({ isVisible }) {
    const { t } = useTranslation9();
    const allowed = usePermission("use");
    if (!allowed) {
      return /* @__PURE__ */ jsx12("p", { className: "p-3 text-xs text-muted-foreground", children: t("card.denied") });
    }
    if (!isVisible) return null;
    return /* @__PURE__ */ jsx12(InboxView, { store, compact: true, onOpenAll: openTab });
  }
  function AlertsTab() {
    const { t } = useTranslation9();
    return /* @__PURE__ */ jsx12(
      PanelShell,
      {
        icon: /* @__PURE__ */ jsx12(Bell, { className: "size-4" }),
        title: t("nav.alerts"),
        scroll: false,
        children: /* @__PURE__ */ jsx12(AlertsView, { store, sections })
      }
    );
  }
  function Toaster() {
    return /* @__PURE__ */ jsx12(AlertToaster, { store, viewId: VIEW_ID });
  }
  app.registerRailItem({
    id: VIEW_ID,
    icon: Bell,
    titleKey: "nav.alerts",
    placement: "footer",
    simplePreset: true,
    promotable: true,
    rightDockable: true,
    separatorAfter: false,
    permission: "use",
    useBadge: () => useUnreadCount(store)
  });
  app.registerPanel(VIEW_ID, Panel);
  app.registerTab(VIEW_ID, AlertsTab, {
    icon: Bell,
    titleKey: "nav.alerts",
    singleton: true,
    hostless: true,
    panelFrame: true
  });
  app.registerDashboardCard({
    id: "alerts-inbox",
    titleKey: "card.title",
    defaultPanel: "side",
    defaultHeight: 280,
    frame: "framed",
    component: InboxCard
  });
  app.registerSlotContribution("shell.overlay", {
    actionId: "alerts.toaster",
    titleKey: "nav.alerts",
    kind: "component",
    component: Toaster
  });
  app.registerExtension("homepage.widgets", {
    id: "alert_feed",
    name: "Alert Feed",
    description: "Your latest alerts",
    category: "monitoring",
    icon: /* @__PURE__ */ jsx12(Bell, { size: 14 }),
    defaultConfig: DEFAULT_ALERT_FEED_CONFIG,
    defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 10 },
    minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 5 },
    components: {
      view: createAlertFeedWidget(createAlertsApi(app.api), store),
      editForm: AlertFeedEditForm,
      label: AlertFeedLabel
    }
  });
  app.registerPaletteEntry({
    id: "alerts.open",
    titleKey: "nav.alerts",
    icon: Bell,
    keywords: ["alerts", "notifications", "inbox", "unread"],
    scope: "global",
    run: () => openTab()
  });
  app.registerAction("alerts.open", () => openTab());
  app.registerAction("alerts.openChannels", () => {
    sections.request("channels");
    openTab();
  });
}
export {
  activate
};
/*! Bundled license information:

lucide-react/dist/esm/Icon.mjs:
  (**
   * @license lucide-react v1.80.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   *)
*/
