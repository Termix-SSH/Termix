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
    const hasAccessibleProp = hasA11yProp(rest);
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

// node_modules/lucide-react/dist/esm/icons/activity.mjs
var __iconData = {
  name: "activity",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
        key: "169zse"
      }
    ]
  ]
};
__iconData.node;
var Activity = createLucideIcon(__iconData);

// node_modules/lucide-react/dist/esm/icons/bookmark.mjs
var __iconData2 = {
  name: "bookmark",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z",
        key: "oz39mx"
      }
    ]
  ]
};
__iconData2.node;
var Bookmark = createLucideIcon(__iconData2);

// node_modules/lucide-react/dist/esm/icons/braces.mjs
var __iconData3 = {
  name: "braces",
  size: 24,
  node: [
    [
      "path",
      { d: "M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1", key: "ezmyqa" }
    ],
    [
      "path",
      {
        d: "M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1",
        key: "e1hn23"
      }
    ]
  ],
  aliases: ["curly-braces"]
};
__iconData3.node;
var Braces = createLucideIcon(__iconData3);

// node_modules/lucide-react/dist/esm/icons/calendar-days.mjs
var __iconData4 = {
  name: "calendar-days",
  size: 24,
  node: [
    ["path", { d: "M8 2v3", key: "1ioesn" }],
    ["path", { d: "M16 2v3", key: "otl347" }],
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2", key: "h1oib" }],
    ["path", { d: "M3 9h18", key: "1pudct" }],
    ["path", { d: "M8 13h.01", key: "1sbv64" }],
    ["path", { d: "M12 13h.01", key: "y0uutt" }],
    ["path", { d: "M16 13h.01", key: "wip0gl" }],
    ["path", { d: "M8 17h.01", key: "p3bg7i" }],
    ["path", { d: "M12 17h.01", key: "p32p05" }],
    ["path", { d: "M16 17h.01", key: "ql8jdd" }]
  ]
};
__iconData4.node;
var CalendarDays = createLucideIcon(__iconData4);

// node_modules/lucide-react/dist/esm/icons/check.mjs
var __iconData5 = {
  name: "check",
  size: 24,
  node: [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]]
};
__iconData5.node;
var Check = createLucideIcon(__iconData5);

// node_modules/lucide-react/dist/esm/icons/chevron-left.mjs
var __iconData6 = {
  name: "chevron-left",
  size: 24,
  node: [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]]
};
__iconData6.node;
var ChevronLeft = createLucideIcon(__iconData6);

// node_modules/lucide-react/dist/esm/icons/chevron-right.mjs
var __iconData7 = {
  name: "chevron-right",
  size: 24,
  node: [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]]
};
__iconData7.node;
var ChevronRight = createLucideIcon(__iconData7);

// node_modules/lucide-react/dist/esm/icons/clock-4.mjs
var __iconData8 = {
  name: "clock-4",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "M12 6v6l4 2", key: "mmk7yg" }]
  ]
};
__iconData8.node;
var Clock4 = createLucideIcon(__iconData8);

// node_modules/lucide-react/dist/esm/icons/clock.mjs
var __iconData9 = {
  name: "clock",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "M12 6v6l4 2", key: "mmk7yg" }]
  ]
};
__iconData9.node;
var Clock = createLucideIcon(__iconData9);

// node_modules/lucide-react/dist/esm/icons/cloud-rain.mjs
var __iconData10 = {
  name: "cloud-rain",
  size: 24,
  node: [
    ["path", { d: "M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242", key: "1pljnt" }],
    ["path", { d: "M16 14v6", key: "1j4efv" }],
    ["path", { d: "M8 14v6", key: "17c4r9" }],
    ["path", { d: "M12 16v6", key: "c8a4gj" }]
  ]
};
__iconData10.node;
var CloudRain = createLucideIcon(__iconData10);

// node_modules/lucide-react/dist/esm/icons/cloud-snow.mjs
var __iconData11 = {
  name: "cloud-snow",
  size: 24,
  node: [
    ["path", { d: "M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242", key: "1pljnt" }],
    ["path", { d: "M8 15h.01", key: "a7atzg" }],
    ["path", { d: "M8 19h.01", key: "puxtts" }],
    ["path", { d: "M12 17h.01", key: "p32p05" }],
    ["path", { d: "M12 21h.01", key: "h35vbk" }],
    ["path", { d: "M16 15h.01", key: "rnfrdf" }],
    ["path", { d: "M16 19h.01", key: "1vcnzz" }]
  ]
};
__iconData11.node;
var CloudSnow = createLucideIcon(__iconData11);

// node_modules/lucide-react/dist/esm/icons/cloud.mjs
var __iconData12 = {
  name: "cloud",
  size: 24,
  node: [["path", { d: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9", key: "1dankx" }]]
};
__iconData12.node;
var Cloud = createLucideIcon(__iconData12);

// node_modules/lucide-react/dist/esm/icons/external-link.mjs
var __iconData13 = {
  name: "external-link",
  size: 24,
  node: [
    ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
    ["path", { d: "M10 14 21 3", key: "gplh6r" }],
    ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
  ]
};
__iconData13.node;
var ExternalLink = createLucideIcon(__iconData13);

// node_modules/lucide-react/dist/esm/icons/file-text.mjs
var __iconData14 = {
  name: "file-text",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
        key: "1oefj6"
      }
    ],
    ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5", key: "wfsgrz" }],
    ["path", { d: "M10 9H8", key: "b1mrlr" }],
    ["path", { d: "M16 13H8", key: "t4e002" }],
    ["path", { d: "M16 17H8", key: "z1uh3a" }]
  ]
};
__iconData14.node;
var FileText = createLucideIcon(__iconData14);

// node_modules/lucide-react/dist/esm/icons/folder.mjs
var __iconData15 = {
  name: "folder",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
        key: "1kt360"
      }
    ]
  ]
};
__iconData15.node;
var Folder = createLucideIcon(__iconData15);

// node_modules/lucide-react/dist/esm/icons/globe.mjs
var __iconData16 = {
  name: "globe",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
    ["path", { d: "M2 12h20", key: "9i4pu4" }]
  ]
};
__iconData16.node;
var Globe = createLucideIcon(__iconData16);

// node_modules/lucide-react/dist/esm/icons/grid-3x3.mjs
var __iconData17 = {
  name: "grid-3x3",
  size: 24,
  node: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
    ["path", { d: "M3 9h18", key: "1pudct" }],
    ["path", { d: "M3 15h18", key: "5xshup" }],
    ["path", { d: "M9 3v18", key: "fh3hqa" }],
    ["path", { d: "M15 3v18", key: "14nvp0" }]
  ],
  aliases: ["grid", "grid-3-x-3"]
};
__iconData17.node;
var Grid3x3 = createLucideIcon(__iconData17);

// node_modules/lucide-react/dist/esm/icons/image.mjs
var __iconData18 = {
  name: "image",
  size: 24,
  node: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
    ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
    ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
  ]
};
__iconData18.node;
var Image = createLucideIcon(__iconData18);

// node_modules/lucide-react/dist/esm/icons/layout-grid.mjs
var __iconData19 = {
  name: "layout-grid",
  size: 24,
  node: [
    ["rect", { width: "7", height: "7", x: "3", y: "3", rx: "1", key: "1g98yp" }],
    ["rect", { width: "7", height: "7", x: "14", y: "3", rx: "1", key: "6d4xhi" }],
    ["rect", { width: "7", height: "7", x: "14", y: "14", rx: "1", key: "nxv5o0" }],
    ["rect", { width: "7", height: "7", x: "3", y: "14", rx: "1", key: "1bb6yr" }]
  ]
};
__iconData19.node;
var LayoutGrid = createLucideIcon(__iconData19);

// node_modules/lucide-react/dist/esm/icons/link.mjs
var __iconData20 = {
  name: "link",
  size: 24,
  node: [
    ["path", { d: "m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13", key: "ql50fw" }],
    ["path", { d: "m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11", key: "sxqmtf" }],
    ["path", { d: "m9 15 6-6", key: "1ygkhp" }]
  ]
};
__iconData20.node;
var Link = createLucideIcon(__iconData20);

// node_modules/lucide-react/dist/esm/icons/list.mjs
var __iconData21 = {
  name: "list",
  size: 24,
  node: [
    ["path", { d: "M3 5h.01", key: "18ugdj" }],
    ["path", { d: "M3 12h.01", key: "nlz23k" }],
    ["path", { d: "M3 19h.01", key: "noohij" }],
    ["path", { d: "M8 5h13", key: "1pao27" }],
    ["path", { d: "M8 12h13", key: "1za7za" }],
    ["path", { d: "M8 19h13", key: "m83p4d" }]
  ]
};
__iconData21.node;
var List = createLucideIcon(__iconData21);

// node_modules/lucide-react/dist/esm/icons/pencil.mjs
var __iconData22 = {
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
__iconData22.node;
var Pencil = createLucideIcon(__iconData22);

// node_modules/lucide-react/dist/esm/icons/play.mjs
var __iconData23 = {
  name: "play",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
        key: "10ikf1"
      }
    ]
  ]
};
__iconData23.node;
var Play = createLucideIcon(__iconData23);

// node_modules/lucide-react/dist/esm/icons/plus.mjs
var __iconData24 = {
  name: "plus",
  size: 24,
  node: [
    ["path", { d: "M5 12h14", key: "1ays0h" }],
    ["path", { d: "M12 5v14", key: "s699le" }]
  ]
};
__iconData24.node;
var Plus = createLucideIcon(__iconData24);

// node_modules/lucide-react/dist/esm/icons/rss.mjs
var __iconData25 = {
  name: "rss",
  size: 24,
  node: [
    ["path", { d: "M4 11a9 9 0 0 1 9 9", key: "pv89mb" }],
    ["path", { d: "M4 4a16 16 0 0 1 16 16", key: "k0647b" }],
    ["circle", { cx: "5", cy: "19", r: "1", key: "bfqh0e" }]
  ]
};
__iconData25.node;
var Rss = createLucideIcon(__iconData25);

// node_modules/lucide-react/dist/esm/icons/search-code.mjs
var __iconData26 = {
  name: "search-code",
  size: 24,
  node: [
    ["path", { d: "m13 13.5 2-2.5-2-2.5", key: "1rvxrh" }],
    ["path", { d: "m21 21-4.3-4.3", key: "1qie3q" }],
    ["path", { d: "M9 8.5 7 11l2 2.5", key: "6ffwbx" }],
    ["circle", { cx: "11", cy: "11", r: "8", key: "4ej97u" }]
  ]
};
__iconData26.node;
var SearchCode = createLucideIcon(__iconData26);

// node_modules/lucide-react/dist/esm/icons/search.mjs
var __iconData27 = {
  name: "search",
  size: 24,
  node: [
    ["path", { d: "m21 21-4.34-4.34", key: "14j7rj" }],
    ["circle", { cx: "11", cy: "11", r: "8", key: "4ej97u" }]
  ]
};
__iconData27.node;
var Search = createLucideIcon(__iconData27);

// node_modules/lucide-react/dist/esm/icons/server.mjs
var __iconData28 = {
  name: "server",
  size: 24,
  node: [
    ["rect", { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2", key: "ngkwjq" }],
    ["rect", { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2", key: "iecqi9" }],
    ["line", { x1: "6", x2: "6.01", y1: "6", y2: "6", key: "16zg32" }],
    ["line", { x1: "6", x2: "6.01", y1: "18", y2: "18", key: "nzw8ys" }]
  ]
};
__iconData28.node;
var Server = createLucideIcon(__iconData28);

// node_modules/lucide-react/dist/esm/icons/sticky-note.mjs
var __iconData29 = {
  name: "sticky-note",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M21 9a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2z",
        key: "1dfntj"
      }
    ],
    ["path", { d: "M15 3v5a1 1 0 0 0 1 1h5", key: "6s6qgf" }]
  ]
};
__iconData29.node;
var StickyNote = createLucideIcon(__iconData29);

// node_modules/lucide-react/dist/esm/icons/sun.mjs
var __iconData30 = {
  name: "sun",
  size: 24,
  node: [
    ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
    ["path", { d: "M12 2v2", key: "tus03m" }],
    ["path", { d: "M12 20v2", key: "1lh1kg" }],
    ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
    ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
    ["path", { d: "M2 12h2", key: "1t8f8n" }],
    ["path", { d: "M20 12h2", key: "1q8mjw" }],
    ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
    ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
  ]
};
__iconData30.node;
var Sun = createLucideIcon(__iconData30);

// node_modules/lucide-react/dist/esm/icons/terminal.mjs
var __iconData31 = {
  name: "terminal",
  size: 24,
  node: [
    ["path", { d: "M12 19h8", key: "baeox8" }],
    ["path", { d: "m4 17 6-6-6-6", key: "1yngyt" }]
  ]
};
__iconData31.node;
var Terminal = createLucideIcon(__iconData31);

// node_modules/lucide-react/dist/esm/icons/thermometer.mjs
var __iconData32 = {
  name: "thermometer",
  size: 24,
  node: [["path", { d: "M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0", key: "1qwqy4" }]]
};
__iconData32.node;
var Thermometer = createLucideIcon(__iconData32);

// node_modules/lucide-react/dist/esm/icons/timer.mjs
var __iconData33 = {
  name: "timer",
  size: 24,
  node: [
    ["line", { x1: "10", x2: "14", y1: "2", y2: "2", key: "14vaq8" }],
    ["line", { x1: "12", x2: "15", y1: "14", y2: "11", key: "17fdiu" }],
    ["circle", { cx: "12", cy: "14", r: "8", key: "1e1u0o" }]
  ]
};
__iconData33.node;
var Timer = createLucideIcon(__iconData33);

// node_modules/lucide-react/dist/esm/icons/trash.mjs
var __iconData34 = {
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
__iconData34.node;
var Trash = createLucideIcon(__iconData34);

// node_modules/lucide-react/dist/esm/icons/type.mjs
var __iconData35 = {
  name: "type",
  size: 24,
  node: [
    ["path", { d: "M12 4v16", key: "1654pz" }],
    ["path", { d: "M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2", key: "e0r10z" }],
    ["path", { d: "M9 20h6", key: "s66wpe" }]
  ]
};
__iconData35.node;
var Type = createLucideIcon(__iconData35);

// node_modules/lucide-react/dist/esm/icons/wifi.mjs
var __iconData36 = {
  name: "wifi",
  size: 24,
  node: [
    ["path", { d: "M12 20h.01", key: "zekei9" }],
    ["path", { d: "M2 8.82a15 15 0 0 1 20 0", key: "dnpr2z" }],
    ["path", { d: "M5 12.859a10 10 0 0 1 14 0", key: "1x1e6c" }],
    ["path", { d: "M8.5 16.429a5 5 0 0 1 7 0", key: "1bycff" }]
  ]
};
__iconData36.node;
var Wifi = createLucideIcon(__iconData36);

// node_modules/lucide-react/dist/esm/icons/wind.mjs
var __iconData37 = {
  name: "wind",
  size: 24,
  node: [
    ["path", { d: "M12.8 19.6A2 2 0 1 0 14 16H2", key: "148xed" }],
    ["path", { d: "M17.5 8a2.5 2.5 0 1 1 2 4H2", key: "1u4tom" }],
    ["path", { d: "M9.8 4.4A2 2 0 1 1 11 8H2", key: "75valh" }]
  ]
};
__iconData37.node;
var Wind = createLucideIcon(__iconData37);

// node_modules/lucide-react/dist/esm/icons/zap.mjs
var __iconData38 = {
  name: "zap",
  size: 24,
  node: [
    [
      "path",
      {
        d: "M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z",
        key: "1ozidm"
      }
    ]
  ]
};
__iconData38.node;
var Zap = createLucideIcon(__iconData38);

// src/frontend/HomepageGrid.tsx
import { useCallback as useCallback2, useEffect as useEffect17, useMemo as useMemo3, useRef as useRef10, useState as useState22 } from "react";
import { useTranslation as useTranslation53 } from "@termix-ssh/plugin-sdk/frontend";
import {
  appendTile as appendTile2,
  Button as Button6,
  EmptyState,
  LoadingState as LoadingState9,
  PanelShell,
  PluginViewPlaceholder,
  TileEditBar,
  TileFrame,
  TileGrid,
  TilePicker,
  useConfirm
} from "@termix-ssh/plugin-sdk/ui";

// src/frontend/types.ts
var GRID_SIZE = 30;

// src/frontend/api.ts
var api = null;
function setHomepageApi(client2) {
  api = client2;
}
function client() {
  if (!api) throw new Error("Homepage plugin API is not ready");
  return api;
}
async function getHomepageItems() {
  const res = await client().get("/items");
  return res.data;
}
async function createHomepageItem(data) {
  const res = await client().post("/items", data);
  return res.data;
}
async function updateHomepageItem(id, data) {
  const res = await client().put(`/items/${id}`, data);
  return res.data;
}
async function deleteHomepageItem(id) {
  await client().delete(`/items/${id}`);
}
async function getHomepageLayout() {
  const res = await client().get("/layout");
  return res.data;
}
async function saveHomepageLayout(layout) {
  const res = await client().put("/layout", layout);
  return res.data;
}
async function openEmbeddedPage(id) {
  const res = await client().post(`/items/${id}/view`);
  return res.data.grant;
}

// src/frontend/grid-layout.ts
import {
  appendTile,
  sanitizeTiles
} from "@termix-ssh/plugin-sdk/ui";
var CANVAS_WIDTH = 1200;
var COLUMN_PX = CANVAS_WIDTH / 12;
var FOLDER_HEIGHT = 36;
function columnsFor(pixels) {
  return Math.max(2, Math.min(12, Math.round(pixels / COLUMN_PX)));
}
function isGridLayout(layout) {
  return layout?.version === 2;
}
function gridFromCanvas(entries, isFolder) {
  if (entries.length === 0) return [];
  const left = Math.min(...entries.map((entry) => entry.x));
  const top = Math.min(...entries.map((entry) => entry.y));
  const right = Math.max(...entries.map((entry) => entry.x + entry.w));
  const scale = 12 / Math.max(right - left, CANVAS_WIDTH);
  const ordered = [...entries].sort((a, b) => a.y - b.y || a.x - b.x);
  return ordered.map((entry) => {
    const w = Math.max(2, Math.min(12, Math.round(entry.w * scale)));
    return {
      id: String(entry.itemId),
      x: Math.min(12 - w, Math.round((entry.x - left) * scale)),
      y: entry.y - top,
      w,
      h: isFolder(entry.itemId) ? FOLDER_HEIGHT : entry.h ?? null
    };
  });
}
function slotsForItems(layout, itemIds, sizeOf, isFolder) {
  const entries = layout?.entries ?? [];
  const known = new Set(itemIds);
  const saved = entries.filter((entry) => known.has(entry.itemId));
  let slots = isGridLayout(layout) ? sanitizeTiles(
    saved.map((entry) => ({ ...entry, id: String(entry.itemId) }))
  ) : gridFromCanvas(saved, isFolder);
  for (const id of itemIds) {
    const size = sizeOf(id);
    slots = appendTile(slots, {
      id: String(id),
      w: columnsFor(size.w),
      h: size.h
    });
  }
  return slots;
}
function layoutFromSlots(slots) {
  return {
    version: 2,
    entries: slots.map((slot) => ({
      itemId: Number(slot.id),
      x: slot.x,
      y: slot.y,
      w: slot.w,
      h: slot.h ?? null
    }))
  };
}

// src/frontend/dialogs/WidgetEditDialog.tsx
import { useState } from "react";

// src/frontend/widgets/WidgetRegistry.ts
import {
  getExtension,
  useExtensions
} from "@termix-ssh/plugin-sdk/frontend";
import { useMemo as useMemo2 } from "react";
var WIDGET_POINT = "homepage.widgets";
var queued = [];
function registerWidget(def) {
  queued.push(def);
}
function drainQueuedWidgets() {
  return queued.splice(0, queued.length);
}
function toExtension(def) {
  const { component, editFormComponent, ...rest } = def;
  return {
    ...rest,
    components: editFormComponent ? { view: component, editForm: editFormComponent } : { view: component }
  };
}
function toDefinition(extension) {
  const view = extension?.components?.view;
  if (!extension || !view) return void 0;
  const { components, ...rest } = extension;
  return {
    ...rest,
    component: view,
    editFormComponent: components?.editForm,
    labelComponent: components?.label
  };
}
function getWidgetType(id) {
  return toDefinition(getExtension(WIDGET_POINT, id));
}
function useWidgetTypes() {
  const extensions = useExtensions(WIDGET_POINT);
  return useMemo2(
    () => extensions.map(toDefinition).filter((def) => !!def),
    [extensions]
  );
}

// src/frontend/dialogs/WidgetEditDialog.tsx
import { useTranslation as useTranslation29 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input21, InlineView, FormFooter } from "@termix-ssh/plugin-sdk/ui";

// src/frontend/dialogs/ServiceLinkEditForm.tsx
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { Input, Switch } from "@termix-ssh/plugin-sdk/ui";
import { jsx, jsxs } from "react/jsx-runtime";
function getAccentColor() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
function ServiceLinkEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation();
  const accent = getAccentColor();
  const showImage = config.showImage ?? true;
  return /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.url") }),
      /* @__PURE__ */ jsx(
        Input,
        {
          value: config.url,
          onChange: (e) => onChange({ ...config, url: e.target.value }),
          placeholder: "https://example.com",
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.description") }),
      /* @__PURE__ */ jsx(
        Input,
        {
          value: config.description ?? "",
          onChange: (e) => onChange({ ...config, description: e.target.value }),
          placeholder: t("homepage.serviceNamePlaceholder"),
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx("label", { className: "text-xs font-medium text-foreground", children: t("homepage.showImage") }),
      /* @__PURE__ */ jsx(
        Switch,
        {
          checked: showImage,
          onCheckedChange: (v) => onChange({ ...config, showImage: v })
        }
      )
    ] }),
    showImage && /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.imageUrl") }),
      /* @__PURE__ */ jsx(
        Input,
        {
          value: config.imageUrl ?? "",
          onChange: (e) => onChange({ ...config, imageUrl: e.target.value || void 0 }),
          placeholder: "https://example.com/logo.png",
          className: "h-8 text-sm"
        }
      ),
      /* @__PURE__ */ jsx("span", { className: "text-[10px] text-muted-foreground/60", children: t("homepage.imageUrlHint") })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.color") }),
      /* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ jsx(
          "input",
          {
            type: "color",
            value: config.accentColor || accent,
            onChange: (e) => onChange({ ...config, accentColor: e.target.value }),
            className: "w-8 h-8 border border-border cursor-pointer"
          }
        ),
        /* @__PURE__ */ jsx(
          Input,
          {
            value: config.accentColor ?? "",
            onChange: (e) => onChange({ ...config, accentColor: e.target.value || void 0 }),
            placeholder: accent,
            className: "h-8 text-sm flex-1"
          }
        )
      ] })
    ] })
  ] });
}

// src/frontend/dialogs/FolderEditForm.tsx
import { useTranslation as useTranslation2 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input2 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
function getAccentColor2() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
function FolderEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation2();
  const accent = getAccentColor2();
  return /* @__PURE__ */ jsx2("div", { className: "flex flex-col gap-3", children: /* @__PURE__ */ jsxs2("div", { className: "flex flex-col gap-1", children: [
    /* @__PURE__ */ jsx2("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.color") }),
    /* @__PURE__ */ jsxs2("div", { className: "flex items-center gap-2", children: [
      /* @__PURE__ */ jsx2(
        "input",
        {
          type: "color",
          value: config.color || accent,
          onChange: (e) => onChange({ ...config, color: e.target.value }),
          className: "w-8 h-8 border border-border cursor-pointer"
        }
      ),
      /* @__PURE__ */ jsx2(
        Input2,
        {
          value: config.color ?? "",
          onChange: (e) => onChange({ ...config, color: e.target.value || void 0 }),
          placeholder: accent,
          className: "h-8 text-sm flex-1"
        }
      )
    ] })
  ] }) });
}

// src/frontend/dialogs/NotesEditForm.tsx
import { useTranslation as useTranslation3 } from "@termix-ssh/plugin-sdk/frontend";
import { Textarea } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
function NotesEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation3();
  return /* @__PURE__ */ jsx3("div", { className: "flex flex-col gap-3", children: /* @__PURE__ */ jsxs3("div", { className: "flex flex-col gap-1", children: [
    /* @__PURE__ */ jsx3("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.content") }),
    /* @__PURE__ */ jsx3(
      Textarea,
      {
        value: config.content,
        onChange: (e) => onChange({ ...config, content: e.target.value }),
        placeholder: t("homepage.notesPlaceholder"),
        className: "text-sm min-h-[120px] resize-none rounded-none"
      }
    )
  ] }) });
}

// src/frontend/dialogs/BookmarkListEditForm.tsx
import { useTranslation as useTranslation4 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input3, Button } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
function BookmarkListEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation4();
  const { links } = config;
  const updateLink = (i, patch) => {
    const next = links.map((l, idx) => idx === i ? { ...l, ...patch } : l);
    onChange({ ...config, links: next });
  };
  const removeLink = (i) => {
    onChange({ ...config, links: links.filter((_, idx) => idx !== i) });
  };
  const addLink = () => {
    onChange({ ...config, links: [...links, { label: "", url: "" }] });
  };
  return /* @__PURE__ */ jsxs4("div", { className: "flex flex-col gap-2 max-h-60 overflow-y-auto pr-1", children: [
    links.map((link, i) => /* @__PURE__ */ jsxs4("div", { className: "flex items-center gap-1.5", children: [
      /* @__PURE__ */ jsx4(
        Input3,
        {
          value: link.label,
          onChange: (e) => updateLink(i, { label: e.target.value }),
          placeholder: t("homepage.linkLabel"),
          className: "h-7 text-xs flex-1"
        }
      ),
      /* @__PURE__ */ jsx4(
        Input3,
        {
          value: link.url,
          onChange: (e) => updateLink(i, { url: e.target.value }),
          placeholder: "https://...",
          className: "h-7 text-xs flex-1"
        }
      ),
      /* @__PURE__ */ jsx4(
        "button",
        {
          onClick: () => removeLink(i),
          className: "p-1 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
          children: /* @__PURE__ */ jsx4(Trash, { size: 12 })
        }
      )
    ] }, i)),
    /* @__PURE__ */ jsxs4(
      Button,
      {
        variant: "outline",
        size: "sm",
        onClick: addLink,
        className: "mt-1 h-7 text-xs gap-1",
        children: [
          /* @__PURE__ */ jsx4(Plus, { size: 11 }),
          " ",
          t("homepage.addLink")
        ]
      }
    )
  ] });
}

// src/frontend/dialogs/ClockEditForm.tsx
import { useTranslation as useTranslation5 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input4, Switch as Switch2 } from "@termix-ssh/plugin-sdk/ui";

// src/frontend/clock-timezone.ts
function normalizeTimezone(timezone) {
  return timezone.trim().replace(/\s+/g, "_");
}
function isValidTimezone(timezone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
function validateClockTimezone(timezone) {
  if (typeof timezone !== "string" || timezone.trim() === "") {
    return { timezone: void 0, valid: true };
  }
  const normalized = normalizeTimezone(timezone);
  return { timezone: normalized, valid: isValidTimezone(normalized) };
}

// src/frontend/dialogs/ClockEditForm.tsx
import { jsx as jsx5, jsxs as jsxs5 } from "react/jsx-runtime";
function ClockEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation5();
  const invalidTimezone = !validateClockTimezone(config.timezone).valid;
  return /* @__PURE__ */ jsxs5("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs5("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx5("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.timezone") }),
      /* @__PURE__ */ jsx5(
        Input4,
        {
          value: config.timezone ?? "",
          onChange: (e) => onChange({ ...config, timezone: e.target.value || void 0 }),
          placeholder: t("homepage.timezonePlaceholder"),
          "aria-invalid": invalidTimezone,
          className: invalidTimezone ? "h-8 text-sm border-destructive" : "h-8 text-sm"
        }
      ),
      invalidTimezone && /* @__PURE__ */ jsx5("p", { className: "text-[10px] text-destructive", children: t("homepage.invalidTimezone") })
    ] }),
    /* @__PURE__ */ jsxs5("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx5("label", { className: "text-xs font-medium text-foreground", children: t("homepage.showSeconds") }),
      /* @__PURE__ */ jsx5(
        Switch2,
        {
          checked: config.showSeconds,
          onCheckedChange: (v) => onChange({ ...config, showSeconds: v })
        }
      )
    ] }),
    /* @__PURE__ */ jsxs5("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx5("label", { className: "text-xs font-medium text-foreground", children: t("homepage.format12h") }),
      /* @__PURE__ */ jsx5(
        Switch2,
        {
          checked: config.format === "12h",
          onCheckedChange: (v) => onChange({ ...config, format: v ? "12h" : "24h" })
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/HostStatusEditForm.tsx
import { useHosts, useTranslation as useTranslation6 } from "@termix-ssh/plugin-sdk/frontend";
import { Select2, Checkbox } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx6, jsxs as jsxs6 } from "react/jsx-runtime";
var METRIC_OPTIONS = [
  { key: "cpu", labelKey: "homepage.metricCpu" },
  { key: "memory", labelKey: "homepage.metricMemory" },
  { key: "disk", labelKey: "homepage.metricDisk" },
  { key: "uptime", labelKey: "homepage.metricUptime" },
  { key: "system", labelKey: "homepage.metricSystem" },
  { key: "network", labelKey: "homepage.metricNetwork" },
  { key: "processes", labelKey: "homepage.metricProcesses" }
];
function HostStatusEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation6();
  const { hosts: allHosts } = useHosts();
  const hosts = allHosts.filter((h) => h.statusCheckEnabled !== false);
  const shownMetrics = config.shownMetrics?.length ? config.shownMetrics : config.showMetrics !== false ? ["cpu", "memory", ...config.showDisk ? ["disk"] : []] : [];
  function toggleMetric(key) {
    const next = shownMetrics.includes(key) ? shownMetrics.filter((k) => k !== key) : [...shownMetrics, key];
    onChange({ ...config, shownMetrics: next });
  }
  return /* @__PURE__ */ jsxs6("div", { className: "flex flex-col gap-4", children: [
    /* @__PURE__ */ jsxs6("div", { className: "flex flex-col gap-1.5", children: [
      /* @__PURE__ */ jsx6("label", { className: "text-xs font-medium text-muted-foreground", children: t("common.host") }),
      /* @__PURE__ */ jsxs6(
        Select2,
        {
          className: "h-8 border border-border bg-background text-sm px-2",
          value: config.hostId || "",
          onChange: (e) => onChange({ ...config, hostId: parseInt(e.target.value) || 0 }),
          children: [
            /* @__PURE__ */ jsx6("option", { value: "", children: t("common.selectHost") }),
            hosts.map((h) => /* @__PURE__ */ jsx6("option", { value: h.id, children: h.name }, h.id))
          ]
        }
      )
    ] }),
    /* @__PURE__ */ jsxs6("div", { className: "flex flex-col gap-1.5", children: [
      /* @__PURE__ */ jsx6("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.displayedMetrics") }),
      /* @__PURE__ */ jsx6("div", { className: "flex flex-col gap-1", children: METRIC_OPTIONS.map(({ key, labelKey }) => /* @__PURE__ */ jsxs6(
        "label",
        {
          className: "flex items-center gap-2 cursor-pointer select-none",
          children: [
            /* @__PURE__ */ jsx6(
              Checkbox,
              {
                checked: shownMetrics.includes(key),
                onCheckedChange: () => toggleMetric(key)
              }
            ),
            /* @__PURE__ */ jsx6("span", { className: "text-xs text-foreground", children: t(labelKey) })
          ]
        },
        key
      )) })
    ] })
  ] });
}

// src/frontend/dialogs/WeatherEditForm.tsx
import { useTranslation as useTranslation7 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input5, Switch as Switch3 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx7, jsxs as jsxs7 } from "react/jsx-runtime";
function WeatherEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation7();
  return /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx7("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.location") }),
      /* @__PURE__ */ jsx7(
        Input5,
        {
          value: config.location,
          onChange: (e) => onChange({ ...config, location: e.target.value }),
          placeholder: t("homepage.locationPlaceholder"),
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs7("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx7("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.temperatureUnit") }),
      /* @__PURE__ */ jsx7("div", { className: "flex gap-0 border border-border", children: ["C", "F"].map((u) => /* @__PURE__ */ jsxs7(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, unit: u }),
          className: `flex-1 h-8 text-xs transition-colors ${config.unit === u ? "bg-accent-brand/10 text-accent-brand" : "text-muted-foreground hover:text-foreground hover:bg-muted/60"}`,
          children: [
            "\xB0",
            u
          ]
        },
        u
      )) })
    ] }),
    /* @__PURE__ */ jsxs7("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx7("label", { className: "text-xs font-medium text-foreground", children: t("homepage.showForecast") }),
      /* @__PURE__ */ jsx7(
        Switch3,
        {
          checked: config.showForecast,
          onCheckedChange: (v) => onChange({ ...config, showForecast: v })
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/IframeEditForm.tsx
import { useTranslation as useTranslation8 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input6, Switch as Switch4 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx8, jsxs as jsxs8 } from "react/jsx-runtime";
function IframeEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation8();
  return /* @__PURE__ */ jsxs8("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs8("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx8("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.url") }),
      /* @__PURE__ */ jsx8(
        Input6,
        {
          value: config.url,
          onChange: (e) => onChange({ ...config, url: e.target.value }),
          placeholder: "https://example.com",
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs8("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx8("label", { className: "text-xs font-medium text-foreground", children: t("homepage.scrolling") }),
      /* @__PURE__ */ jsx8(
        Switch4,
        {
          checked: config.scrolling,
          onCheckedChange: (v) => onChange({ ...config, scrolling: v })
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/RssFeedEditForm.tsx
import { useTranslation as useTranslation9 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input7, Switch as Switch5 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx9, jsxs as jsxs9 } from "react/jsx-runtime";
function RssFeedEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation9();
  return /* @__PURE__ */ jsxs9("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs9("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx9("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.feedUrl") }),
      /* @__PURE__ */ jsx9(
        Input7,
        {
          value: config.feedUrl,
          onChange: (e) => onChange({ ...config, feedUrl: e.target.value }),
          placeholder: "https://example.com/feed.xml",
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs9("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx9("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.maxItems") }),
      /* @__PURE__ */ jsx9(
        Input7,
        {
          type: "number",
          min: 1,
          max: 50,
          value: config.maxItems,
          onChange: (e) => onChange({
            ...config,
            maxItems: Math.max(1, Math.min(50, Number(e.target.value)))
          }),
          className: "h-8 text-sm"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs9("div", { className: "flex items-center justify-between", children: [
      /* @__PURE__ */ jsx9("label", { className: "text-xs font-medium text-foreground", children: t("homepage.showDescription") }),
      /* @__PURE__ */ jsx9(
        Switch5,
        {
          checked: config.showDescription,
          onCheckedChange: (v) => onChange({ ...config, showDescription: v })
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/HostGridEditForm.tsx
import { Checkbox as Checkbox2 } from "@termix-ssh/plugin-sdk/ui";
import { useHosts as useHosts2, useTranslation as useTranslation10 } from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx10, jsxs as jsxs10 } from "react/jsx-runtime";
function HostGridEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation10();
  const { hosts } = useHosts2();
  const toggleHost = (id) => {
    const next = config.hostIds.includes(id) ? config.hostIds.filter((x) => x !== id) : [...config.hostIds, id];
    onChange({ ...config, hostIds: next });
  };
  return /* @__PURE__ */ jsxs10("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs10("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx10("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.hostGridHosts") }),
      /* @__PURE__ */ jsxs10("div", { className: "flex flex-col gap-0.5 max-h-40 overflow-y-auto border border-border/40 p-1", children: [
        hosts.length === 0 && /* @__PURE__ */ jsx10("span", { className: "text-[10px] text-muted-foreground p-1", children: t("homepage.noHosts") }),
        hosts.map((h) => {
          const id = Number(h.id);
          return /* @__PURE__ */ jsxs10(
            "label",
            {
              className: "flex items-center gap-2 text-[10px] cursor-pointer px-1 py-0.5 hover:bg-muted/40",
              children: [
                /* @__PURE__ */ jsx10(
                  Checkbox2,
                  {
                    checked: config.hostIds.includes(id),
                    onCheckedChange: () => toggleHost(id)
                  }
                ),
                h.name
              ]
            },
            h.id
          );
        })
      ] }),
      /* @__PURE__ */ jsx10("span", { className: "text-[9px] text-muted-foreground", children: t("homepage.hostGridAllHint") })
    ] }),
    /* @__PURE__ */ jsxs10("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx10("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.columns") }),
      /* @__PURE__ */ jsx10("div", { className: "flex gap-1", children: [2, 3, 4].map((c) => /* @__PURE__ */ jsx10(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, columns: c }),
          className: `px-3 py-0.5 text-[10px] font-medium border transition-colors ${config.columns === c ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: c
        },
        c
      )) })
    ] }),
    /* @__PURE__ */ jsxs10("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx10(
        Checkbox2,
        {
          checked: config.showIp,
          onCheckedChange: (checked) => onChange({ ...config, showIp: checked === true })
        }
      ),
      t("homepage.showIp")
    ] })
  ] });
}

// src/frontend/dialogs/PingStatusEditForm.tsx
import { useTranslation as useTranslation11 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input8, Button as Button2, Checkbox as Checkbox3 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx11, jsxs as jsxs11 } from "react/jsx-runtime";
function PingStatusEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation11();
  const { urls, refreshInterval, showLatency } = config;
  const updateUrl = (i, patch) => {
    onChange({
      ...config,
      urls: urls.map((u, idx) => idx === i ? { ...u, ...patch } : u)
    });
  };
  const removeUrl = (i) => onChange({ ...config, urls: urls.filter((_, idx) => idx !== i) });
  const addUrl = () => onChange({ ...config, urls: [...urls, { label: "", url: "" }] });
  return /* @__PURE__ */ jsxs11("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs11("div", { className: "flex flex-col gap-2 max-h-48 overflow-y-auto pr-1", children: [
      urls.map((u, i) => /* @__PURE__ */ jsxs11("div", { className: "flex items-center gap-1.5", children: [
        /* @__PURE__ */ jsx11(
          Input8,
          {
            value: u.label,
            onChange: (e) => updateUrl(i, { label: e.target.value }),
            placeholder: t("homepage.pingLabel"),
            className: "h-7 text-xs flex-1"
          }
        ),
        /* @__PURE__ */ jsx11(
          Input8,
          {
            value: u.url,
            onChange: (e) => updateUrl(i, { url: e.target.value }),
            placeholder: "https://...",
            className: "h-7 text-xs flex-1"
          }
        ),
        /* @__PURE__ */ jsx11(
          "button",
          {
            onClick: () => removeUrl(i),
            className: "p-1 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
            children: /* @__PURE__ */ jsx11(Trash, { size: 12 })
          }
        )
      ] }, i)),
      /* @__PURE__ */ jsxs11(
        Button2,
        {
          variant: "outline",
          size: "sm",
          onClick: addUrl,
          className: "mt-1 h-7 text-xs gap-1",
          children: [
            /* @__PURE__ */ jsx11(Plus, { size: 11 }),
            " ",
            t("homepage.addPingUrl")
          ]
        }
      )
    ] }),
    /* @__PURE__ */ jsxs11("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsxs11("label", { className: "text-xs font-medium text-muted-foreground", children: [
        t("homepage.refreshInterval"),
        " (",
        t("homepage.seconds"),
        ")"
      ] }),
      /* @__PURE__ */ jsx11(
        Input8,
        {
          type: "number",
          min: 10,
          max: 3600,
          value: refreshInterval,
          onChange: (e) => onChange({
            ...config,
            refreshInterval: Math.max(10, Number(e.target.value))
          }),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs11("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx11(
        Checkbox3,
        {
          checked: showLatency,
          onCheckedChange: (checked) => onChange({ ...config, showLatency: checked === true })
        }
      ),
      t("homepage.showLatency")
    ] })
  ] });
}

// src/frontend/dialogs/RecentActivityEditForm.tsx
import {
  useActivityTypes,
  useTranslation as useTranslation12
} from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input9, Checkbox as Checkbox4 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx12, jsxs as jsxs12 } from "react/jsx-runtime";
function RecentActivityEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation12();
  const activityTypes = useActivityTypes();
  const toggleType = (type) => {
    const next = config.filterTypes.includes(type) ? config.filterTypes.filter((x) => x !== type) : [...config.filterTypes, type];
    onChange({ ...config, filterTypes: next });
  };
  return /* @__PURE__ */ jsxs12("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs12("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx12("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.maxItems") }),
      /* @__PURE__ */ jsx12(
        Input9,
        {
          type: "number",
          min: 1,
          max: 50,
          value: config.maxItems,
          onChange: (e) => onChange({
            ...config,
            maxItems: Math.max(1, Number(e.target.value))
          }),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs12("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx12("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.filterActivityTypes") }),
      /* @__PURE__ */ jsx12("div", { className: "flex flex-wrap gap-1", children: activityTypes.map((type) => /* @__PURE__ */ jsx12(
        "button",
        {
          type: "button",
          onClick: () => toggleType(type),
          className: `px-2 py-0.5 text-[10px] border transition-colors ${config.filterTypes.includes(type) || config.filterTypes.length === 0 ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: type.replace("_", " ")
        },
        type
      )) }),
      /* @__PURE__ */ jsx12("span", { className: "text-[9px] text-muted-foreground", children: t("homepage.filterTypesHint") })
    ] }),
    /* @__PURE__ */ jsxs12("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx12(
        Checkbox4,
        {
          checked: config.showTimestamp,
          onCheckedChange: (checked) => onChange({ ...config, showTimestamp: checked === true })
        }
      ),
      t("homepage.showTimestamp")
    ] })
  ] });
}

// src/frontend/dialogs/TermixUptimeEditForm.tsx
import { Checkbox as Checkbox5 } from "@termix-ssh/plugin-sdk/ui";
import { useTranslation as useTranslation13 } from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx13, jsxs as jsxs13 } from "react/jsx-runtime";
function TermixUptimeEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation13();
  return /* @__PURE__ */ jsx13("div", { className: "flex flex-col gap-2", children: /* @__PURE__ */ jsxs13("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
    /* @__PURE__ */ jsx13(
      Checkbox5,
      {
        checked: config.showDetailed,
        onCheckedChange: (checked) => onChange({ ...config, showDetailed: checked === true })
      }
    ),
    t("homepage.showSeconds")
  ] }) });
}

// src/frontend/dialogs/SystemOverviewEditForm.tsx
import { Checkbox as Checkbox6 } from "@termix-ssh/plugin-sdk/ui";
import { useTranslation as useTranslation14 } from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx14, jsxs as jsxs14 } from "react/jsx-runtime";
function SystemOverviewEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation14();
  return /* @__PURE__ */ jsxs14("div", { className: "flex flex-col gap-2", children: [
    /* @__PURE__ */ jsxs14("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx14(
        Checkbox6,
        {
          checked: config.showVersion,
          onCheckedChange: (checked) => onChange({ ...config, showVersion: checked === true })
        }
      ),
      t("homepage.overviewVersion")
    ] }),
    /* @__PURE__ */ jsxs14("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx14(
        Checkbox6,
        {
          checked: config.showDbHealth,
          onCheckedChange: (checked) => onChange({ ...config, showDbHealth: checked === true })
        }
      ),
      t("homepage.overviewDatabase")
    ] }),
    /* @__PURE__ */ jsxs14("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx14(
        Checkbox6,
        {
          checked: config.showUptime,
          onCheckedChange: (checked) => onChange({ ...config, showUptime: checked === true })
        }
      ),
      t("homepage.overviewUptime")
    ] })
  ] });
}

// src/frontend/dialogs/SshTerminalEditForm.tsx
import { Checkbox as Checkbox7 } from "@termix-ssh/plugin-sdk/ui";
import { useTranslation as useTranslation16 } from "@termix-ssh/plugin-sdk/frontend";

// src/frontend/dialogs/SingleHostEditForm.tsx
import {
  useTranslation as useTranslation15,
  useHosts as useHosts3
} from "@termix-ssh/plugin-sdk/frontend";
import { Select2 as Select22 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx15, jsxs as jsxs15 } from "react/jsx-runtime";
function SingleHostEditForm({
  hostId,
  onChange,
  filter
}) {
  const { t } = useTranslation15();
  const { hosts: allHosts } = useHosts3();
  const hosts = filter ? allHosts.filter(filter) : allHosts;
  return /* @__PURE__ */ jsxs15("div", { className: "flex flex-col gap-1", children: [
    /* @__PURE__ */ jsx15("label", { className: "text-xs font-medium text-muted-foreground", children: t("common.host") }),
    /* @__PURE__ */ jsxs15(
      Select22,
      {
        value: hostId || "",
        onChange: (e) => onChange(Number(e.target.value)),
        className: "h-8 text-xs border border-border bg-background px-2",
        children: [
          /* @__PURE__ */ jsx15("option", { value: "", children: t("common.selectHost") }),
          hosts.map((h) => /* @__PURE__ */ jsx15("option", { value: h.id, children: h.name || h.ip }, h.id))
        ]
      }
    )
  ] });
}

// src/frontend/dialogs/SshTerminalEditForm.tsx
import { jsx as jsx16, jsxs as jsxs16 } from "react/jsx-runtime";
function SshTerminalEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation16();
  return /* @__PURE__ */ jsxs16("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsx16(
      SingleHostEditForm,
      {
        hostId: config.hostId,
        onChange: (hostId) => onChange({ ...config, hostId }),
        filter: (h) => !!h.enableSsh
      }
    ),
    /* @__PURE__ */ jsxs16("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx16(
        Checkbox7,
        {
          checked: config.autoConnect,
          onCheckedChange: (checked) => onChange({ ...config, autoConnect: checked === true })
        }
      ),
      t("homepage.sshTerminalAutoConnect")
    ] })
  ] });
}

// src/frontend/dialogs/QuickConnectEditForm.tsx
import { Checkbox as Checkbox8 } from "@termix-ssh/plugin-sdk/ui";
import {
  useHostActions,
  useHosts as useHosts4,
  useTranslation as useTranslation17
} from "@termix-ssh/plugin-sdk/frontend";

// src/frontend/quick-connect-targets.ts
function quickConnectTargets(actions) {
  const seen = /* @__PURE__ */ new Set();
  const fromPlugins = [];
  for (const action of actions) {
    if (!action.tabType || seen.has(action.tabType)) continue;
    seen.add(action.tabType);
    fromPlugins.push({
      type: action.tabType,
      icon: action.icon,
      labelKey: action.titleKey,
      enabled: (h) => {
        try {
          return action.when(h);
        } catch {
          return false;
        }
      }
    });
  }
  return fromPlugins;
}

// src/frontend/dialogs/QuickConnectEditForm.tsx
import { jsx as jsx17, jsxs as jsxs17 } from "react/jsx-runtime";
function QuickConnectEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation17();
  const { hosts } = useHosts4();
  const targets = quickConnectTargets(useHostActions());
  const toggleHost = (id) => {
    const current = config.hostIds;
    const ids = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    onChange({ ...config, hostIds: ids });
  };
  const toggleType = (type) => {
    const types = config.connectionTypes.includes(type) ? config.connectionTypes.filter((x) => x !== type) : [...config.connectionTypes, type];
    onChange({ ...config, connectionTypes: types });
  };
  return /* @__PURE__ */ jsxs17("div", { className: "flex flex-col gap-4", children: [
    /* @__PURE__ */ jsxs17("div", { className: "flex flex-col gap-1.5", children: [
      /* @__PURE__ */ jsx17("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.selectHosts") }),
      /* @__PURE__ */ jsxs17("div", { className: "flex flex-col gap-1 max-h-36 overflow-y-auto border border-border/30 p-2", children: [
        hosts.length === 0 && /* @__PURE__ */ jsx17("span", { className: "text-xs text-muted-foreground/60", children: t("homepage.noHosts") }),
        hosts.map((h) => {
          const id = Number(h.id);
          return /* @__PURE__ */ jsxs17(
            "label",
            {
              className: "flex items-center gap-2 text-xs cursor-pointer",
              children: [
                /* @__PURE__ */ jsx17(
                  Checkbox8,
                  {
                    checked: config.hostIds.includes(id),
                    onCheckedChange: () => toggleHost(id)
                  }
                ),
                /* @__PURE__ */ jsx17("span", { className: "truncate", children: h.name || h.ip })
              ]
            },
            h.id
          );
        })
      ] }),
      /* @__PURE__ */ jsx17("p", { className: "text-[10px] text-muted-foreground/60", children: t("homepage.hostGridAllHint") })
    ] }),
    /* @__PURE__ */ jsxs17("div", { className: "flex flex-col gap-1.5", children: [
      /* @__PURE__ */ jsx17("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.connectionTypes") }),
      /* @__PURE__ */ jsx17("div", { className: "grid grid-cols-2 gap-1", children: targets.map(({ type, labelKey }) => /* @__PURE__ */ jsxs17(
        "label",
        {
          className: "flex items-center gap-2 text-xs cursor-pointer",
          children: [
            /* @__PURE__ */ jsx17(
              Checkbox8,
              {
                checked: config.connectionTypes.includes(type),
                onCheckedChange: () => toggleType(type)
              }
            ),
            t(labelKey, type)
          ]
        },
        type
      )) })
    ] }),
    /* @__PURE__ */ jsxs17("div", { className: "flex flex-col gap-1.5", children: [
      /* @__PURE__ */ jsx17("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.layout") }),
      /* @__PURE__ */ jsx17("div", { className: "flex gap-3", children: ["list", "grid"].map((l) => /* @__PURE__ */ jsxs17(
        "label",
        {
          className: "flex items-center gap-1.5 text-xs cursor-pointer",
          children: [
            /* @__PURE__ */ jsx17(
              "input",
              {
                type: "radio",
                name: "layout",
                value: l,
                checked: config.layout === l,
                onChange: () => onChange({ ...config, layout: l }),
                className: "accent-accent-brand"
              }
            ),
            l === "list" ? t("homepage.listLayout") : t("homepage.gridLayout")
          ]
        },
        l
      )) })
    ] }),
    /* @__PURE__ */ jsxs17("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx17(
        Checkbox8,
        {
          checked: config.showStatus,
          onCheckedChange: (checked) => onChange({ ...config, showStatus: checked === true })
        }
      ),
      t("homepage.showStatus")
    ] })
  ] });
}

// src/frontend/dialogs/CalendarEditForm.tsx
import { useTranslation as useTranslation18 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input10, Checkbox as Checkbox9 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx18, jsxs as jsxs18 } from "react/jsx-runtime";
function CalendarEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation18();
  return /* @__PURE__ */ jsxs18("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs18("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx18("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.timezone") }),
      /* @__PURE__ */ jsx18(
        Input10,
        {
          value: config.timezone ?? "",
          onChange: (e) => onChange({ ...config, timezone: e.target.value || void 0 }),
          placeholder: "UTC",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs18("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx18(
        Checkbox9,
        {
          checked: config.startOnMonday,
          onCheckedChange: (checked) => onChange({ ...config, startOnMonday: checked === true })
        }
      ),
      t("homepage.startOnMonday")
    ] })
  ] });
}

// src/frontend/dialogs/CountdownEditForm.tsx
import { useTranslation as useTranslation19 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input11, Checkbox as Checkbox10 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx19, jsxs as jsxs19 } from "react/jsx-runtime";
function CountdownEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation19();
  return /* @__PURE__ */ jsxs19("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs19("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx19("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.countdownLabel") }),
      /* @__PURE__ */ jsx19(
        Input11,
        {
          value: config.label,
          onChange: (e) => onChange({ ...config, label: e.target.value }),
          placeholder: t("homepage.countdownLabelPlaceholder"),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs19("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx19("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.targetDate") }),
      /* @__PURE__ */ jsx19(
        Input11,
        {
          type: "datetime-local",
          value: config.targetDate,
          onChange: (e) => onChange({ ...config, targetDate: e.target.value }),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs19("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx19(
        Checkbox10,
        {
          checked: config.showDays,
          onCheckedChange: (checked) => onChange({ ...config, showDays: checked === true })
        }
      ),
      t("homepage.countdownShowDays")
    ] }),
    /* @__PURE__ */ jsxs19("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx19(
        Checkbox10,
        {
          checked: config.showHours,
          onCheckedChange: (checked) => onChange({ ...config, showHours: checked === true })
        }
      ),
      t("homepage.countdownShowHours")
    ] })
  ] });
}

// src/frontend/dialogs/SearchBarEditForm.tsx
import { useTranslation as useTranslation20 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input12, Checkbox as Checkbox11 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx20, jsxs as jsxs20 } from "react/jsx-runtime";
var ENGINES = [
  { id: "google", label: "Google" },
  { id: "duckduckgo", label: "DuckDuckGo" },
  { id: "bing", label: "Bing" },
  { id: "custom", label: "Custom" }
];
function SearchBarEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation20();
  return /* @__PURE__ */ jsxs20("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs20("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx20("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.searchEngine") }),
      /* @__PURE__ */ jsx20("div", { className: "flex flex-wrap gap-1", children: ENGINES.map((e) => /* @__PURE__ */ jsx20(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, engine: e.id }),
          className: `px-2 py-0.5 text-[10px] border transition-colors ${config.engine === e.id ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: e.label
        },
        e.id
      )) })
    ] }),
    config.engine === "custom" && /* @__PURE__ */ jsxs20("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx20("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.customSearchUrl") }),
      /* @__PURE__ */ jsx20(
        Input12,
        {
          value: config.customUrl ?? "",
          onChange: (e) => onChange({ ...config, customUrl: e.target.value }),
          placeholder: "https://example.com/search?q={q}",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs20("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx20("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.searchPlaceholderLabel") }),
      /* @__PURE__ */ jsx20(
        Input12,
        {
          value: config.placeholder ?? "",
          onChange: (e) => onChange({ ...config, placeholder: e.target.value || void 0 }),
          placeholder: t("homepage.searchPlaceholderHint"),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs20("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx20(
        Checkbox11,
        {
          checked: config.openInNewTab,
          onCheckedChange: (checked) => onChange({ ...config, openInNewTab: checked === true })
        }
      ),
      t("homepage.openInNewTab")
    ] })
  ] });
}

// src/frontend/dialogs/TextBannerEditForm.tsx
import { useTranslation as useTranslation21 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input13, Textarea as Textarea2 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx21, jsxs as jsxs21 } from "react/jsx-runtime";
var SIZES = [
  { id: "sm", label: "SM" },
  { id: "md", label: "MD" },
  { id: "lg", label: "LG" },
  { id: "xl", label: "XL" }
];
var ALIGNS = [
  { id: "left", label: "Left" },
  { id: "center", label: "Center" },
  { id: "right", label: "Right" }
];
var WEIGHTS = [
  { id: "normal", label: "Normal" },
  { id: "semibold", label: "Semibold" },
  { id: "bold", label: "Bold" }
];
function TextBannerEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation21();
  const ButtonGroup = ({
    opts,
    value,
    onSelect
  }) => /* @__PURE__ */ jsx21("div", { className: "flex gap-1", children: opts.map((o) => /* @__PURE__ */ jsx21(
    "button",
    {
      type: "button",
      onClick: () => onSelect(o.id),
      className: `px-2 py-0.5 text-[10px] border transition-colors ${value === o.id ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
      children: o.label
    },
    o.id
  )) });
  return /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx21("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.content") }),
      /* @__PURE__ */ jsx21(
        Textarea2,
        {
          value: config.text,
          onChange: (e) => onChange({ ...config, text: e.target.value }),
          rows: 2,
          className: "text-sm min-h-[60px] resize-none rounded-none"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx21("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.fontSize") }),
      /* @__PURE__ */ jsx21(
        ButtonGroup,
        {
          opts: SIZES,
          value: config.fontSize,
          onSelect: (v) => onChange({ ...config, fontSize: v })
        }
      )
    ] }),
    /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx21("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.textAlign") }),
      /* @__PURE__ */ jsx21(
        ButtonGroup,
        {
          opts: ALIGNS,
          value: config.textAlign,
          onSelect: (v) => onChange({ ...config, textAlign: v })
        }
      )
    ] }),
    /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx21("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.fontWeight") }),
      /* @__PURE__ */ jsx21(
        ButtonGroup,
        {
          opts: WEIGHTS,
          value: config.fontWeight,
          onSelect: (v) => onChange({ ...config, fontWeight: v })
        }
      )
    ] }),
    /* @__PURE__ */ jsxs21("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx21("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.backgroundColor") }),
      /* @__PURE__ */ jsxs21("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ jsx21(
          "input",
          {
            type: "color",
            value: config.backgroundColor ?? "#1e1e2e",
            onChange: (e) => onChange({ ...config, backgroundColor: e.target.value }),
            className: "w-8 h-8 border border-border cursor-pointer"
          }
        ),
        /* @__PURE__ */ jsx21(
          Input13,
          {
            value: config.backgroundColor ?? "",
            onChange: (e) => onChange({
              ...config,
              backgroundColor: e.target.value || void 0
            }),
            placeholder: "#1e1e2e",
            className: "h-8 text-sm flex-1"
          }
        ),
        config.backgroundColor && /* @__PURE__ */ jsx21(
          "button",
          {
            type: "button",
            onClick: () => onChange({ ...config, backgroundColor: void 0 }),
            className: "text-[10px] text-muted-foreground hover:text-foreground shrink-0",
            children: t("homepage.clearColor")
          }
        )
      ] })
    ] })
  ] });
}

// src/frontend/dialogs/ImageWidgetEditForm.tsx
import { useTranslation as useTranslation22 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input14 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx22, jsxs as jsxs22 } from "react/jsx-runtime";
function ImageWidgetEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation22();
  return /* @__PURE__ */ jsxs22("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs22("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx22("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.imageUrl") }),
      /* @__PURE__ */ jsx22(
        Input14,
        {
          value: config.imageUrl,
          onChange: (e) => onChange({ ...config, imageUrl: e.target.value }),
          placeholder: "https://example.com/image.png",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs22("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx22("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.imageLinkUrl") }),
      /* @__PURE__ */ jsx22(
        Input14,
        {
          value: config.linkUrl ?? "",
          onChange: (e) => onChange({ ...config, linkUrl: e.target.value || void 0 }),
          placeholder: "https://example.com",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs22("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx22("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.imageFit") }),
      /* @__PURE__ */ jsx22("div", { className: "flex gap-1", children: ["contain", "cover", "fill"].map((f) => /* @__PURE__ */ jsx22(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, fit: f }),
          className: `px-2 py-0.5 text-[10px] border transition-colors capitalize ${config.fit === f ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: f
        },
        f
      )) })
    ] }),
    /* @__PURE__ */ jsxs22("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx22("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.altText") }),
      /* @__PURE__ */ jsx22(
        Input14,
        {
          value: config.alt ?? "",
          onChange: (e) => onChange({ ...config, alt: e.target.value || void 0 }),
          placeholder: t("homepage.altTextPlaceholder"),
          className: "h-8 text-xs"
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/MarkdownNotesEditForm.tsx
import { useTranslation as useTranslation23 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input15, Textarea as Textarea3, Checkbox as Checkbox12 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx23, jsxs as jsxs23 } from "react/jsx-runtime";
function MarkdownNotesEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation23();
  return /* @__PURE__ */ jsxs23("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs23("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx23("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.content") }),
      /* @__PURE__ */ jsx23(
        Textarea3,
        {
          value: config.content,
          onChange: (e) => onChange({ ...config, content: e.target.value }),
          className: "text-sm min-h-[120px] resize-none rounded-none font-mono"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs23("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx23(
        Checkbox12,
        {
          checked: config.renderMarkdown,
          onCheckedChange: (checked) => onChange({ ...config, renderMarkdown: checked === true })
        }
      ),
      t("homepage.renderMarkdown")
    ] }),
    /* @__PURE__ */ jsxs23("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx23("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.backgroundColor") }),
      /* @__PURE__ */ jsxs23("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ jsx23(
          "input",
          {
            type: "color",
            value: config.backgroundColor ?? "#1e1e2e",
            onChange: (e) => onChange({ ...config, backgroundColor: e.target.value }),
            className: "w-8 h-8 border border-border cursor-pointer"
          }
        ),
        /* @__PURE__ */ jsx23(
          Input15,
          {
            value: config.backgroundColor ?? "",
            onChange: (e) => onChange({
              ...config,
              backgroundColor: e.target.value || void 0
            }),
            placeholder: "#1e1e2e",
            className: "h-8 text-sm flex-1"
          }
        ),
        config.backgroundColor && /* @__PURE__ */ jsx23(
          "button",
          {
            type: "button",
            onClick: () => onChange({ ...config, backgroundColor: void 0 }),
            className: "text-[10px] text-muted-foreground hover:text-foreground shrink-0",
            children: t("homepage.clearColor")
          }
        )
      ] })
    ] })
  ] });
}

// src/frontend/dialogs/CustomApiEditForm.tsx
import { useTranslation as useTranslation24 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input16 } from "@termix-ssh/plugin-sdk/ui";
import { Fragment, jsx as jsx24, jsxs as jsxs24 } from "react/jsx-runtime";
var MODES = [
  { id: "value", label: "Value" },
  { id: "json", label: "JSON" },
  { id: "table", label: "Table" }
];
function CustomApiEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation24();
  return /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.url") }),
      /* @__PURE__ */ jsx24(
        Input16,
        {
          value: config.url,
          onChange: (e) => onChange({ ...config, url: e.target.value }),
          placeholder: "https://api.example.com/data",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.displayMode") }),
      /* @__PURE__ */ jsx24("div", { className: "flex gap-1", children: MODES.map((m) => /* @__PURE__ */ jsx24(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, displayMode: m.id }),
          className: `px-2 py-0.5 text-[10px] border transition-colors ${config.displayMode === m.id ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: m.label
        },
        m.id
      )) })
    ] }),
    config.displayMode === "value" && /* @__PURE__ */ jsxs24(Fragment, { children: [
      /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1", children: [
        /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.displayField") }),
        /* @__PURE__ */ jsx24(
          Input16,
          {
            value: config.displayField ?? "",
            onChange: (e) => onChange({
              ...config,
              displayField: e.target.value || void 0
            }),
            placeholder: "data.temperature",
            className: "h-8 text-xs"
          }
        )
      ] }),
      /* @__PURE__ */ jsxs24("div", { className: "flex gap-2", children: [
        /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1 flex-1", children: [
          /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.customApiLabel") }),
          /* @__PURE__ */ jsx24(
            Input16,
            {
              value: config.label ?? "",
              onChange: (e) => onChange({ ...config, label: e.target.value || void 0 }),
              placeholder: t("homepage.customApiLabelPlaceholder"),
              className: "h-8 text-xs"
            }
          )
        ] }),
        /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1 w-20", children: [
          /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.customApiUnit") }),
          /* @__PURE__ */ jsx24(
            Input16,
            {
              value: config.unit ?? "",
              onChange: (e) => onChange({ ...config, unit: e.target.value || void 0 }),
              placeholder: "\xB0C",
              className: "h-8 text-xs"
            }
          )
        ] })
      ] })
    ] }),
    config.displayMode === "table" && /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx24("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.jsonPath") }),
      /* @__PURE__ */ jsx24(
        Input16,
        {
          value: config.jsonPath ?? "",
          onChange: (e) => onChange({ ...config, jsonPath: e.target.value || void 0 }),
          placeholder: "data.items",
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs24("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsxs24("label", { className: "text-xs font-medium text-muted-foreground", children: [
        t("homepage.refreshInterval"),
        " (",
        t("homepage.seconds"),
        ")"
      ] }),
      /* @__PURE__ */ jsx24(
        Input16,
        {
          type: "number",
          min: 10,
          max: 86400,
          value: config.refreshInterval,
          onChange: (e) => onChange({
            ...config,
            refreshInterval: Math.max(10, Number(e.target.value))
          }),
          className: "h-8 text-xs"
        }
      )
    ] })
  ] });
}

// src/frontend/dialogs/ServiceGridEditForm.tsx
import { useTranslation as useTranslation25 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input17, Button as Button3, Checkbox as Checkbox13 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx25, jsxs as jsxs25 } from "react/jsx-runtime";
function ServiceGridEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation25();
  const { services, columns, showLabels, iconSize } = config;
  const updateItem = (i, patch) => {
    onChange({
      ...config,
      services: services.map((s, idx) => idx === i ? { ...s, ...patch } : s)
    });
  };
  const removeItem = (i) => onChange({ ...config, services: services.filter((_, idx) => idx !== i) });
  const addItem = () => onChange({ ...config, services: [...services, { label: "", url: "" }] });
  return /* @__PURE__ */ jsxs25("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs25("div", { className: "flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-1", children: [
      services.map((s, i) => /* @__PURE__ */ jsxs25("div", { className: "flex items-center gap-1.5", children: [
        /* @__PURE__ */ jsx25(
          Input17,
          {
            value: s.label,
            onChange: (e) => updateItem(i, { label: e.target.value }),
            placeholder: t("homepage.linkLabel"),
            className: "h-7 text-xs flex-1"
          }
        ),
        /* @__PURE__ */ jsx25(
          Input17,
          {
            value: s.url,
            onChange: (e) => updateItem(i, { url: e.target.value }),
            placeholder: "https://...",
            className: "h-7 text-xs flex-1"
          }
        ),
        /* @__PURE__ */ jsx25(
          "button",
          {
            onClick: () => removeItem(i),
            className: "p-1 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
            children: /* @__PURE__ */ jsx25(Trash, { size: 12 })
          }
        )
      ] }, i)),
      /* @__PURE__ */ jsxs25(
        Button3,
        {
          variant: "outline",
          size: "sm",
          onClick: addItem,
          className: "mt-1 h-7 text-xs gap-1",
          children: [
            /* @__PURE__ */ jsx25(Plus, { size: 11 }),
            " ",
            t("homepage.addService")
          ]
        }
      )
    ] }),
    /* @__PURE__ */ jsxs25("div", { className: "flex gap-3", children: [
      /* @__PURE__ */ jsxs25("div", { className: "flex flex-col gap-1", children: [
        /* @__PURE__ */ jsx25("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.columns") }),
        /* @__PURE__ */ jsx25("div", { className: "flex gap-1", children: [2, 3, 4].map((c) => /* @__PURE__ */ jsx25(
          "button",
          {
            type: "button",
            onClick: () => onChange({ ...config, columns: c }),
            className: `px-3 py-0.5 text-[10px] border transition-colors ${columns === c ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
            children: c
          },
          c
        )) })
      ] }),
      /* @__PURE__ */ jsxs25("div", { className: "flex flex-col gap-1", children: [
        /* @__PURE__ */ jsx25("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.iconSize") }),
        /* @__PURE__ */ jsx25("div", { className: "flex gap-1", children: ["sm", "md", "lg"].map((s) => /* @__PURE__ */ jsx25(
          "button",
          {
            type: "button",
            onClick: () => onChange({ ...config, iconSize: s }),
            className: `px-2 py-0.5 text-[10px] border transition-colors uppercase ${iconSize === s ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
            children: s
          },
          s
        )) })
      ] })
    ] }),
    /* @__PURE__ */ jsxs25("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx25(
        Checkbox13,
        {
          checked: showLabels,
          onCheckedChange: (checked) => onChange({ ...config, showLabels: checked === true })
        }
      ),
      t("homepage.showLabels")
    ] })
  ] });
}

// src/frontend/dialogs/DashboardLinksEditForm.tsx
import { useTranslation as useTranslation26 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input18, Checkbox as Checkbox14 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx26, jsxs as jsxs26 } from "react/jsx-runtime";
function DashboardLinksEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation26();
  return /* @__PURE__ */ jsxs26("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs26("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx26("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.columns") }),
      /* @__PURE__ */ jsx26("div", { className: "flex gap-1", children: [1, 2, 3].map((c) => /* @__PURE__ */ jsx26(
        "button",
        {
          type: "button",
          onClick: () => onChange({ ...config, columns: c }),
          className: `px-3 py-0.5 text-[10px] border transition-colors ${config.columns === c ? "bg-accent-brand border-accent-brand text-white" : "border-border text-muted-foreground"}`,
          children: c
        },
        c
      )) })
    ] }),
    /* @__PURE__ */ jsxs26("div", { className: "flex flex-col gap-1", children: [
      /* @__PURE__ */ jsx26("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.maxItems") }),
      /* @__PURE__ */ jsx26(
        Input18,
        {
          type: "number",
          min: 1,
          max: 100,
          value: config.maxItems ?? "",
          onChange: (e) => onChange({
            ...config,
            maxItems: e.target.value ? Number(e.target.value) : void 0
          }),
          placeholder: t("homepage.noLimit"),
          className: "h-8 text-xs"
        }
      )
    ] }),
    /* @__PURE__ */ jsxs26("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx26(
        Checkbox14,
        {
          checked: config.showIcons,
          onCheckedChange: (checked) => onChange({ ...config, showIcons: checked === true })
        }
      ),
      t("homepage.showImage")
    ] })
  ] });
}

// src/frontend/dialogs/SearchLinksEditForm.tsx
import { useTranslation as useTranslation27 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input19, Button as Button4 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx27, jsxs as jsxs27 } from "react/jsx-runtime";
function SearchLinksEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation27();
  const { shortcuts } = config;
  const update = (i, patch) => {
    onChange({
      ...config,
      shortcuts: shortcuts.map(
        (s, idx) => idx === i ? { ...s, ...patch } : s
      )
    });
  };
  const remove = (i) => onChange({ ...config, shortcuts: shortcuts.filter((_, idx) => idx !== i) });
  const add = () => onChange({
    ...config,
    shortcuts: [...shortcuts, { label: "", queryTemplate: "" }]
  });
  return /* @__PURE__ */ jsx27("div", { className: "flex flex-col gap-3", children: /* @__PURE__ */ jsxs27("div", { className: "flex flex-col gap-2 max-h-56 overflow-y-auto pr-1", children: [
    shortcuts.map((s, i) => /* @__PURE__ */ jsxs27(
      "div",
      {
        className: "flex flex-col gap-1 border border-border/40 p-2",
        children: [
          /* @__PURE__ */ jsxs27("div", { className: "flex items-center gap-1.5", children: [
            /* @__PURE__ */ jsx27(
              Input19,
              {
                value: s.icon ?? "",
                onChange: (e) => update(i, { icon: e.target.value || void 0 }),
                placeholder: "\u{1F50D}",
                className: "h-6 text-xs w-10 text-center"
              }
            ),
            /* @__PURE__ */ jsx27(
              Input19,
              {
                value: s.label,
                onChange: (e) => update(i, { label: e.target.value }),
                placeholder: t("homepage.linkLabel"),
                className: "h-6 text-xs flex-1"
              }
            ),
            /* @__PURE__ */ jsx27(
              "button",
              {
                onClick: () => remove(i),
                className: "p-1 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
                children: /* @__PURE__ */ jsx27(Trash, { size: 12 })
              }
            )
          ] }),
          /* @__PURE__ */ jsx27(
            Input19,
            {
              value: s.queryTemplate,
              onChange: (e) => update(i, { queryTemplate: e.target.value }),
              placeholder: "https://example.com/search?q={q}",
              className: "h-6 text-xs"
            }
          )
        ]
      },
      i
    )),
    /* @__PURE__ */ jsxs27(
      Button4,
      {
        variant: "outline",
        size: "sm",
        onClick: add,
        className: "mt-1 h-7 text-xs gap-1",
        children: [
          /* @__PURE__ */ jsx27(Plus, { size: 11 }),
          " ",
          t("homepage.addSearchShortcut")
        ]
      }
    )
  ] }) });
}

// src/frontend/dialogs/LinkTreeEditForm.tsx
import { useTranslation as useTranslation28 } from "@termix-ssh/plugin-sdk/frontend";
import { Input as Input20, Button as Button5, Checkbox as Checkbox15 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx28, jsxs as jsxs28 } from "react/jsx-runtime";
function LinkTreeEditForm({
  config,
  onChange
}) {
  const { t } = useTranslation28();
  const { sections, compact } = config;
  const updateSection = (si, patch) => {
    onChange({
      ...config,
      sections: sections.map((s, i) => i === si ? { ...s, ...patch } : s)
    });
  };
  const removeSection = (si) => onChange({ ...config, sections: sections.filter((_, i) => i !== si) });
  const addSection = () => onChange({
    ...config,
    sections: [...sections, { heading: "", links: [] }]
  });
  const updateLink = (si, li, patch) => {
    const newSections = sections.map((s, i) => {
      if (i !== si) return s;
      return {
        ...s,
        links: s.links.map((l, j) => j === li ? { ...l, ...patch } : l)
      };
    });
    onChange({ ...config, sections: newSections });
  };
  const removeLink = (si, li) => {
    const newSections = sections.map(
      (s, i) => i !== si ? s : { ...s, links: s.links.filter((_, j) => j !== li) }
    );
    onChange({ ...config, sections: newSections });
  };
  const addLink = (si) => {
    const newSections = sections.map(
      (s, i) => i !== si ? s : { ...s, links: [...s.links, { label: "", url: "" }] }
    );
    onChange({ ...config, sections: newSections });
  };
  return /* @__PURE__ */ jsxs28("div", { className: "flex flex-col gap-3", children: [
    /* @__PURE__ */ jsxs28("div", { className: "flex flex-col gap-2 max-h-64 overflow-y-auto pr-1", children: [
      sections.map((section, si) => /* @__PURE__ */ jsxs28(
        "div",
        {
          className: "flex flex-col gap-1 border border-border/40 p-2",
          children: [
            /* @__PURE__ */ jsxs28("div", { className: "flex items-center gap-1.5", children: [
              /* @__PURE__ */ jsx28(
                Input20,
                {
                  value: section.heading,
                  onChange: (e) => updateSection(si, { heading: e.target.value }),
                  placeholder: t("homepage.sectionHeading"),
                  className: "h-6 text-xs flex-1 font-semibold"
                }
              ),
              /* @__PURE__ */ jsx28(
                "button",
                {
                  onClick: () => removeSection(si),
                  className: "p-1 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
                  children: /* @__PURE__ */ jsx28(Trash, { size: 12 })
                }
              )
            ] }),
            /* @__PURE__ */ jsxs28("div", { className: "flex flex-col gap-0.5 pl-2", children: [
              section.links.map((link, li) => /* @__PURE__ */ jsxs28("div", { className: "flex items-center gap-1", children: [
                /* @__PURE__ */ jsx28(
                  Input20,
                  {
                    value: link.label,
                    onChange: (e) => updateLink(si, li, { label: e.target.value }),
                    placeholder: t("homepage.linkLabel"),
                    className: "h-6 text-[10px] flex-1"
                  }
                ),
                /* @__PURE__ */ jsx28(
                  Input20,
                  {
                    value: link.url,
                    onChange: (e) => updateLink(si, li, { url: e.target.value }),
                    placeholder: "https://...",
                    className: "h-6 text-[10px] flex-1"
                  }
                ),
                /* @__PURE__ */ jsx28(
                  "button",
                  {
                    onClick: () => removeLink(si, li),
                    className: "p-0.5 hover:bg-destructive/10 text-muted-foreground hover:text-destructive",
                    children: /* @__PURE__ */ jsx28(Trash, { size: 10 })
                  }
                )
              ] }, li)),
              /* @__PURE__ */ jsxs28(
                "button",
                {
                  onClick: () => addLink(si),
                  className: "flex items-center gap-0.5 text-[9px] text-accent-brand hover:opacity-80 mt-0.5 self-start",
                  children: [
                    /* @__PURE__ */ jsx28(Plus, { size: 9 }),
                    " ",
                    t("homepage.addLink")
                  ]
                }
              )
            ] })
          ]
        },
        si
      )),
      /* @__PURE__ */ jsxs28(
        Button5,
        {
          variant: "outline",
          size: "sm",
          onClick: addSection,
          className: "mt-1 h-7 text-xs gap-1",
          children: [
            /* @__PURE__ */ jsx28(Plus, { size: 11 }),
            " ",
            t("homepage.addSection")
          ]
        }
      )
    ] }),
    /* @__PURE__ */ jsxs28("label", { className: "flex items-center gap-2 text-xs text-muted-foreground cursor-pointer", children: [
      /* @__PURE__ */ jsx28(
        Checkbox15,
        {
          checked: compact,
          onCheckedChange: (checked) => onChange({ ...config, compact: checked === true })
        }
      ),
      t("homepage.compactMode")
    ] })
  ] });
}

// src/frontend/dialogs/WidgetEditDialog.tsx
import { jsx as jsx29, jsxs as jsxs29 } from "react/jsx-runtime";
function WidgetEditDialog({
  widget,
  onSave,
  onClose
}) {
  const { t } = useTranslation29();
  const [title, setTitle] = useState(widget?.title ?? "");
  const [config, setConfig] = useState(
    widget?.config ?? {}
  );
  if (!widget) return null;
  const clockTimezone = widget.typeId === "clock" ? validateClockTimezone(config.timezone) : null;
  const configInvalid = clockTimezone ? !clockTimezone.valid : false;
  const handleSave = () => {
    if (configInvalid) return;
    onSave(
      widget.id,
      title || null,
      clockTimezone ? { ...config, timezone: clockTimezone.timezone } : config
    );
    onClose();
  };
  const renderForm = () => {
    switch (widget.typeId) {
      case "service_link":
        return /* @__PURE__ */ jsx29(
          ServiceLinkEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "folder":
        return /* @__PURE__ */ jsx29(
          FolderEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "notes":
        return /* @__PURE__ */ jsx29(
          NotesEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "bookmark_list":
        return /* @__PURE__ */ jsx29(
          BookmarkListEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "clock":
        return /* @__PURE__ */ jsx29(
          ClockEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "host_status":
        return /* @__PURE__ */ jsx29(
          HostStatusEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "weather":
        return /* @__PURE__ */ jsx29(
          WeatherEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "iframe_embed":
        return /* @__PURE__ */ jsx29(
          IframeEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "rss_feed":
        return /* @__PURE__ */ jsx29(
          RssFeedEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "host_grid":
        return /* @__PURE__ */ jsx29(
          HostGridEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "ping_status":
        return /* @__PURE__ */ jsx29(
          PingStatusEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "recent_activity":
        return /* @__PURE__ */ jsx29(
          RecentActivityEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "termix_uptime":
        return /* @__PURE__ */ jsx29(
          TermixUptimeEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "system_overview":
        return /* @__PURE__ */ jsx29(
          SystemOverviewEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "ssh_terminal":
        return /* @__PURE__ */ jsx29(
          SshTerminalEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "quick_connect":
        return /* @__PURE__ */ jsx29(
          QuickConnectEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "calendar":
        return /* @__PURE__ */ jsx29(
          CalendarEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "countdown":
        return /* @__PURE__ */ jsx29(
          CountdownEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "search_bar":
        return /* @__PURE__ */ jsx29(
          SearchBarEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "text_banner":
        return /* @__PURE__ */ jsx29(
          TextBannerEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "image_widget":
        return /* @__PURE__ */ jsx29(
          ImageWidgetEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "markdown_notes":
        return /* @__PURE__ */ jsx29(
          MarkdownNotesEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "custom_api":
        return /* @__PURE__ */ jsx29(
          CustomApiEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "service_grid":
        return /* @__PURE__ */ jsx29(
          ServiceGridEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "dashboard_links":
        return /* @__PURE__ */ jsx29(
          DashboardLinksEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "search_links":
        return /* @__PURE__ */ jsx29(
          SearchLinksEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      case "link_tree":
        return /* @__PURE__ */ jsx29(
          LinkTreeEditForm,
          {
            config,
            onChange: (c) => setConfig(c)
          }
        );
      default: {
        const EditForm = getWidgetType(widget.typeId)?.editFormComponent;
        return EditForm ? /* @__PURE__ */ jsx29(EditForm, { config, onChange: setConfig }) : null;
      }
    }
  };
  return /* @__PURE__ */ jsx29(
    InlineView,
    {
      open: !!widget,
      onOpenChange: (open) => {
        if (!open) onClose();
      },
      title: t("homepage.editWidget"),
      footer: /* @__PURE__ */ jsx29(
        FormFooter,
        {
          onCancel: onClose,
          cancelLabel: t("homepage.cancel"),
          onSave: () => void handleSave(),
          saveLabel: t("homepage.save"),
          disabled: configInvalid
        }
      ),
      children: /* @__PURE__ */ jsxs29("div", { className: "flex flex-col gap-4", children: [
        /* @__PURE__ */ jsxs29("div", { className: "flex flex-col gap-1", children: [
          /* @__PURE__ */ jsx29("label", { className: "text-xs font-medium text-muted-foreground", children: t("homepage.title_label") }),
          /* @__PURE__ */ jsx29(
            Input21,
            {
              value: title,
              onChange: (e) => setTitle(e.target.value),
              placeholder: t("homepage.widgetTitlePlaceholder"),
              className: "h-8 text-sm"
            }
          )
        ] }),
        renderForm()
      ] })
    }
  );
}

// src/frontend/widgets/ServiceLinkWidget.tsx
import { useRef, useState as useState3, useEffect as useEffect2 } from "react";

// src/frontend/widgets/remote-image.ts
import { useEffect, useState as useState2 } from "react";
var loaded = /* @__PURE__ */ new Map();
function load(url) {
  let pending = loaded.get(url);
  if (!pending) {
    pending = fetch(`/plugins/homepage/image?url=${encodeURIComponent(url)}`).then(
      async (response) => response.ok ? URL.createObjectURL(await response.blob()) : null
    ).catch(() => null);
    loaded.set(url, pending);
    void pending.then((src) => {
      if (!src) loaded.delete(url);
    });
  }
  return pending;
}
function useRemoteImage(url) {
  const [src, setSrc] = useState2(
    url ? void 0 : null
  );
  useEffect(() => {
    if (!url) {
      setSrc(null);
      return;
    }
    if (/^(data|blob):/i.test(url)) {
      setSrc(url);
      return;
    }
    let live = true;
    setSrc(void 0);
    void load(url).then((value) => {
      if (live) setSrc(value);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return src;
}

// src/frontend/widgets/ServiceLinkWidget.tsx
import { jsx as jsx30, jsxs as jsxs30 } from "react/jsx-runtime";
function getAccentColor3() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
function getFaviconUrl(url) {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}
function ServiceLinkWidget({
  widget,
  config,
  isReadOnly
}) {
  const { url, description, accentColor, imageUrl, showImage = true } = config;
  const resolvedImageUrl = showImage ? imageUrl || (url ? getFaviconUrl(url) : null) : null;
  const mouseDownPosRef = useRef(null);
  const [imgFailed, setImgFailed] = useState3(false);
  const imageSrc = useRemoteImage(resolvedImageUrl);
  useEffect2(() => {
    setImgFailed(false);
  }, [resolvedImageUrl]);
  let displayLabel = widget.title;
  if (!displayLabel && url) {
    try {
      displayLabel = new URL(url).hostname;
    } catch {
      displayLabel = url;
    }
  }
  const accentBorder = accentColor || getAccentColor3();
  const imgSize = 40;
  const content = /* @__PURE__ */ jsxs30(
    "div",
    {
      className: "group flex flex-col items-center justify-center gap-1.5 w-full h-full p-2 select-none border-t-2 relative overflow-hidden",
      style: { borderTopColor: `${accentBorder}80` },
      children: [
        imageSrc && !imgFailed ? /* @__PURE__ */ jsx30(
          "img",
          {
            src: imageSrc,
            alt: "",
            className: "shrink-0 transition-transform duration-150 group-hover:scale-110 object-contain",
            style: { width: imgSize, height: imgSize },
            onError: () => setImgFailed(true)
          }
        ) : showImage ? /* @__PURE__ */ jsx30(
          ExternalLink,
          {
            className: "shrink-0 text-accent-brand transition-transform duration-150 group-hover:scale-110",
            style: { width: imgSize * 0.75, height: imgSize * 0.75 }
          }
        ) : null,
        /* @__PURE__ */ jsx30("span", { className: "text-xs font-semibold text-foreground text-center leading-tight w-full truncate px-1", children: displayLabel }),
        description && /* @__PURE__ */ jsx30("span", { className: "text-[10px] text-muted-foreground text-center w-full truncate px-1", children: description }),
        !isReadOnly && url && /* @__PURE__ */ jsx30(
          ExternalLink,
          {
            size: 10,
            className: "absolute top-1.5 right-1.5 text-muted-foreground/0 group-hover:text-muted-foreground/60 transition-colors duration-150"
          }
        )
      ]
    }
  );
  if (isReadOnly || !url) return content;
  return /* @__PURE__ */ jsx30(
    "a",
    {
      href: url,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "block w-full h-full no-underline",
      onMouseDown: (e) => {
        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e) => {
        const start = mouseDownPosRef.current;
        if (start && (Math.abs(e.clientX - start.x) > 4 || Math.abs(e.clientY - start.y) > 4)) {
          e.preventDefault();
        }
        mouseDownPosRef.current = null;
      },
      children: content
    }
  );
}
registerWidget({
  id: "service_link",
  name: "Service Link",
  description: "A clickable tile linking to a service URL",
  category: "links",
  icon: /* @__PURE__ */ jsx30(ExternalLink, { size: 14 }),
  defaultConfig: { url: "", description: "", showImage: true },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ServiceLinkWidget
});

// src/frontend/widgets/ClockWidget.tsx
import { useState as useState4 } from "react";

// src/frontend/use-page-visible-interval.ts
import { useEffect as useEffect3, useRef as useRef2 } from "react";
function isDocumentVisible() {
  if (typeof document === "undefined") return true;
  return document.visibilityState !== "hidden";
}
function usePageVisibleInterval(callback, intervalMs, enabled = true, options = {}) {
  const { runOnMount = true } = options;
  const callbackRef = useRef2(callback);
  callbackRef.current = callback;
  useEffect3(() => {
    if (!enabled || intervalMs <= 0) return;
    let intervalId = null;
    const tick = () => {
      callbackRef.current();
    };
    const start = () => {
      if (intervalId !== null) return;
      intervalId = setInterval(tick, intervalMs);
    };
    const stop = () => {
      if (intervalId === null) return;
      clearInterval(intervalId);
      intervalId = null;
    };
    const onVisibility = () => {
      if (isDocumentVisible()) {
        tick();
        start();
      } else {
        stop();
      }
    };
    if (isDocumentVisible()) {
      if (runOnMount) tick();
      start();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, enabled, runOnMount]);
}

// src/frontend/widgets/ClockWidget.tsx
import { WidgetTitle } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx31, jsxs as jsxs31 } from "react/jsx-runtime";
function ClockWidget({ widget, config }) {
  const { showSeconds, format } = config;
  const timezone = config.timezone && isValidTimezone(config.timezone) ? config.timezone : void 0;
  const [now, setNow] = useState4(/* @__PURE__ */ new Date());
  usePageVisibleInterval(
    () => setNow(/* @__PURE__ */ new Date()),
    showSeconds ? 1e3 : 3e4
  );
  const opts = {
    hour: "2-digit",
    minute: "2-digit",
    ...showSeconds ? { second: "2-digit" } : {},
    hour12: format === "12h",
    ...timezone ? { timeZone: timezone } : {}
  };
  const dateOpts = {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...timezone ? { timeZone: timezone } : {}
  };
  const timeStr = now.toLocaleTimeString(void 0, opts);
  const dateStr = now.toLocaleDateString(void 0, dateOpts);
  return /* @__PURE__ */ jsxs31("div", { className: "flex flex-col w-full h-full overflow-hidden select-none", children: [
    /* @__PURE__ */ jsx31(WidgetTitle, { title: widget.title, icon: /* @__PURE__ */ jsx31(Clock, { size: 11 }) }),
    /* @__PURE__ */ jsxs31("div", { className: "flex flex-col items-center justify-center flex-1 gap-1 p-3 overflow-auto", children: [
      /* @__PURE__ */ jsx31("span", { className: "text-2xl font-bold tabular-nums text-accent-brand", children: timeStr }),
      /* @__PURE__ */ jsx31("span", { className: "text-xs text-muted-foreground", children: dateStr }),
      timezone && /* @__PURE__ */ jsx31("span", { className: "text-[10px] text-muted-foreground/60", children: timezone })
    ] })
  ] });
}
registerWidget({
  id: "clock",
  name: "Clock",
  description: "A live clock with configurable timezone",
  category: "info",
  icon: /* @__PURE__ */ jsx31(Clock, { size: 14 }),
  defaultConfig: { showSeconds: true, format: "24h" },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 5 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ClockWidget
});

// src/frontend/widgets/NotesWidget.tsx
import { useTranslation as useTranslation30 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle2 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx32, jsxs as jsxs32 } from "react/jsx-runtime";
function NotesWidget({ widget, config }) {
  const { t } = useTranslation30();
  const { content, backgroundColor } = config;
  return /* @__PURE__ */ jsxs32(
    "div",
    {
      className: "flex flex-col w-full h-full overflow-hidden",
      style: { background: backgroundColor || void 0 },
      children: [
        /* @__PURE__ */ jsx32(WidgetTitle2, { title: widget.title, icon: /* @__PURE__ */ jsx32(StickyNote, { size: 11 }) }),
        /* @__PURE__ */ jsx32("div", { className: "flex-1 overflow-auto p-3", children: /* @__PURE__ */ jsx32("pre", { className: "text-xs text-foreground whitespace-pre-wrap break-words font-sans leading-relaxed select-text w-full", children: content || /* @__PURE__ */ jsx32("span", { className: "text-muted-foreground italic", children: t("homepage.emptyNote") }) }) })
      ]
    }
  );
}
registerWidget({
  id: "notes",
  name: "Notes",
  description: "A text notes widget",
  category: "info",
  icon: /* @__PURE__ */ jsx32(StickyNote, { size: 14 }),
  defaultConfig: { content: "" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: NotesWidget
});

// src/frontend/widgets/BookmarkListWidget.tsx
import { useTranslation as useTranslation31 } from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx33, jsxs as jsxs33 } from "react/jsx-runtime";
function BookmarkListWidget({
  config,
  widget,
  isReadOnly
}) {
  const { t } = useTranslation31();
  const { links } = config;
  return /* @__PURE__ */ jsxs33("div", { className: "w-full h-full flex flex-col overflow-hidden", children: [
    widget.title && /* @__PURE__ */ jsxs33("div", { className: "flex items-center gap-2 px-3 py-1.5 border-b border-border shrink-0", children: [
      /* @__PURE__ */ jsx33(Bookmark, { size: 11, className: "text-accent-brand shrink-0" }),
      /* @__PURE__ */ jsx33("span", { className: "text-[10px] font-semibold text-muted-foreground uppercase tracking-widest truncate", children: widget.title })
    ] }),
    /* @__PURE__ */ jsxs33("div", { className: "flex-1 overflow-auto p-3 gap-1 flex flex-col", children: [
      links.length === 0 && /* @__PURE__ */ jsx33("span", { className: "text-xs text-muted-foreground italic", children: t("homepage.noBookmarks") }),
      links.map(
        (link, i) => isReadOnly ? /* @__PURE__ */ jsxs33(
          "div",
          {
            className: "flex items-center gap-2 text-xs text-foreground py-1",
            children: [
              /* @__PURE__ */ jsx33(Bookmark, { size: 10, className: "text-muted-foreground shrink-0" }),
              /* @__PURE__ */ jsx33("span", { className: "truncate", children: link.label || link.url })
            ]
          },
          i
        ) : /* @__PURE__ */ jsxs33(
          "a",
          {
            href: link.url,
            target: "_blank",
            rel: "noopener noreferrer",
            className: "flex items-center gap-2 text-xs text-foreground hover:text-primary py-1 no-underline group",
            children: [
              /* @__PURE__ */ jsx33(Bookmark, { size: 10, className: "text-muted-foreground shrink-0" }),
              /* @__PURE__ */ jsx33("span", { className: "truncate flex-1", children: link.label || link.url }),
              /* @__PURE__ */ jsx33(
                ExternalLink,
                {
                  size: 8,
                  className: "text-muted-foreground/0 group-hover:text-muted-foreground/60 shrink-0"
                }
              )
            ]
          },
          i
        )
      )
    ] })
  ] });
}
registerWidget({
  id: "bookmark_list",
  name: "Bookmarks",
  description: "A list of quick links",
  category: "links",
  icon: /* @__PURE__ */ jsx33(Bookmark, { size: 14 }),
  defaultConfig: { links: [] },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 10 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: BookmarkListWidget
});

// src/frontend/widgets/HostStatusWidget.tsx
import {
  useTranslation as useTranslation32,
  useHost,
  useHostStatus
} from "@termix-ssh/plugin-sdk/frontend";
import { DataSlot, WidgetTitle as WidgetTitle3 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx34, jsxs as jsxs34 } from "react/jsx-runtime";
function getAccentColor4() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
var DEFAULT_METRICS = ["cpu", "memory"];
function migrateConfig(config) {
  if (config.shownMetrics?.length) return config.shownMetrics;
  if (config.showMetrics === false) return [];
  const metrics = ["cpu", "memory"];
  if (config.showDisk) metrics.push("disk");
  return metrics;
}
function HostStatusWidget({
  widget,
  config
}) {
  const { t } = useTranslation32();
  const shownMetrics = migrateConfig(config);
  const { hostId } = config;
  const host = useHost(hostId || void 0);
  const statusInfo = useHostStatus(hostId || void 0);
  const needsMetrics = shownMetrics.length > 0;
  if (!hostId) {
    return /* @__PURE__ */ jsx34("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noHostSelected") });
  }
  const status = statusInfo?.status;
  const online = status === "online";
  const known = online || status === "offline";
  const onlineColor = !known ? "#6b7280" : online ? getAccentColor4() : "#ef4444";
  const onlineLabel = !known ? t("common.unknown") : online ? t("common.online") : t("common.offline");
  return /* @__PURE__ */ jsxs34("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx34(WidgetTitle3, { title: widget.title, icon: /* @__PURE__ */ jsx34(Server, { size: 11 }) }),
    /* @__PURE__ */ jsxs34(
      "div",
      {
        className: `flex flex-col gap-2.5 p-3 flex-1 overflow-auto ${!needsMetrics ? "justify-center" : ""}`,
        children: [
          /* @__PURE__ */ jsxs34("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ jsx34(Server, { size: 14, className: "text-muted-foreground shrink-0" }),
            /* @__PURE__ */ jsx34("span", { className: "text-xs font-semibold text-foreground truncate flex-1", children: host?.name ?? `Host #${hostId}` }),
            /* @__PURE__ */ jsxs34("span", { className: "flex items-center gap-1 shrink-0", children: [
              /* @__PURE__ */ jsx34(
                "span",
                {
                  className: "w-1.5 h-1.5 shrink-0 rounded-full",
                  style: { background: onlineColor }
                }
              ),
              /* @__PURE__ */ jsx34(
                "span",
                {
                  className: "text-[10px] font-medium",
                  style: { color: onlineColor },
                  children: onlineLabel
                }
              )
            ] })
          ] }),
          needsMetrics && /* @__PURE__ */ jsx34(
            DataSlot,
            {
              slotId: "homepage.hostMetrics",
              rowKey: hostId,
              context: { hostId, shownMetrics, online },
              layout: "stack"
            }
          )
        ]
      }
    )
  ] });
}
registerWidget({
  id: "host_status",
  name: "Host Status",
  description: "Shows live status and metrics for an SSH host",
  category: "system",
  icon: /* @__PURE__ */ jsx34(Server, { size: 14 }),
  defaultConfig: { hostId: 0, shownMetrics: DEFAULT_METRICS },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: HostStatusWidget
});

// src/frontend/widgets/FolderWidget.tsx
import { jsx as jsx35, jsxs as jsxs35 } from "react/jsx-runtime";
function FolderWidget({ widget, config }) {
  const accentColor = config.color || getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
  return /* @__PURE__ */ jsx35(
    "div",
    {
      className: "w-full h-full flex flex-col",
      style: {
        background: `${accentColor}10`,
        borderTop: `2px solid ${accentColor}60`
      },
      children: /* @__PURE__ */ jsxs35("div", { className: "flex items-center gap-1.5 px-2 py-1.5 select-none", children: [
        /* @__PURE__ */ jsx35(Folder, { size: 11, style: { color: accentColor }, className: "shrink-0" }),
        /* @__PURE__ */ jsx35("span", { className: "text-xs font-semibold text-foreground truncate", children: widget.title || "Folder" })
      ] })
    }
  );
}
registerWidget({
  id: "folder",
  name: "Folder",
  description: "A heading for a group of widgets",
  category: "links",
  icon: /* @__PURE__ */ jsx35(Folder, { size: 14 }),
  defaultConfig: { isExpanded: true },
  defaultSize: { w: GRID_SIZE * 40, h: 36 },
  minSize: { w: GRID_SIZE * 2, h: 36 },
  component: FolderWidget
});

// src/frontend/widgets/WeatherWidget.tsx
import { usePluginApi, useTranslation as useTranslation33 } from "@termix-ssh/plugin-sdk/frontend";
import { useEffect as useEffect4, useState as useState5 } from "react";
import {
  WidgetTitle as WidgetTitle4,
  runVisibleInterval,
  LoadingState
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx36, jsxs as jsxs36 } from "react/jsx-runtime";
function weatherIcon(code, size = 20) {
  const n = Number(code);
  if (n === 113) return /* @__PURE__ */ jsx36(Sun, { size, className: "text-warning" });
  if (n <= 119) return /* @__PURE__ */ jsx36(Cloud, { size, className: "text-gray-400" });
  if (n <= 143) return /* @__PURE__ */ jsx36(Cloud, { size, className: "text-gray-400" });
  if (n <= 266) return /* @__PURE__ */ jsx36(CloudRain, { size, className: "text-blue-400" });
  if (n <= 335) return /* @__PURE__ */ jsx36(CloudSnow, { size, className: "text-blue-200" });
  if (n <= 389) return /* @__PURE__ */ jsx36(CloudRain, { size, className: "text-blue-500" });
  return /* @__PURE__ */ jsx36(Wind, { size, className: "text-muted-foreground" });
}
function celsiusToF(c) {
  return Math.round(c * 9 / 5 + 32);
}
function WeatherWidget({
  widget,
  config
}) {
  const { t } = useTranslation33();
  const api2 = usePluginApi();
  const { location, unit, showForecast } = config;
  const [data, setData] = useState5(null);
  const [error, setError] = useState5(false);
  useEffect4(() => {
    if (!location) return;
    let cancelled = false;
    const fetchWeather = async () => {
      try {
        setError(false);
        const res = await api2.get("/proxy", {
          params: {
            url: `https://wttr.in/${encodeURIComponent(location)}?format=j1`,
            ttl: 600
          }
        });
        if (!cancelled) setData(res.data);
      } catch {
        if (!cancelled) setError(true);
      }
    };
    fetchWeather();
    const stop = runVisibleInterval(
      () => {
        void fetchWeather();
      },
      10 * 60 * 1e3
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [location]);
  if (!location) {
    return /* @__PURE__ */ jsx36("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground/60 p-3 text-center", children: t("homepage.configureLocation") });
  }
  if (error) {
    return /* @__PURE__ */ jsx36("div", { className: "flex items-center justify-center w-full h-full text-xs text-destructive/70 p-3 text-center", children: t("homepage.weatherLoadFailed", { location }) });
  }
  if (!data) {
    return /* @__PURE__ */ jsx36(LoadingState, { compact: true, label: t("common.loading") });
  }
  const current = data.current_condition[0];
  const area = data.nearest_area[0];
  const cityName = area?.areaName[0]?.value ?? location;
  const tempC = Number(current.temp_C);
  const feelsC = Number(current.FeelsLikeC);
  const displayTemp = unit === "F" ? `${celsiusToF(tempC)}\xB0F` : `${tempC}\xB0C`;
  const displayFeels = unit === "F" ? `${celsiusToF(feelsC)}\xB0F` : `${feelsC}\xB0C`;
  const desc = current.weatherDesc[0]?.value ?? "";
  const code = current.weatherCode;
  return /* @__PURE__ */ jsxs36("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx36(WidgetTitle4, { title: widget.title, icon: /* @__PURE__ */ jsx36(Sun, { size: 11 }) }),
    /* @__PURE__ */ jsxs36("div", { className: "flex flex-col flex-1 p-3 gap-2 overflow-auto", children: [
      /* @__PURE__ */ jsxs36("div", { className: "flex items-center gap-3 flex-1 min-h-0", children: [
        /* @__PURE__ */ jsx36("div", { className: "shrink-0", children: weatherIcon(code, 32) }),
        /* @__PURE__ */ jsxs36("div", { className: "flex flex-col min-w-0", children: [
          /* @__PURE__ */ jsx36("span", { className: "text-2xl font-bold text-foreground leading-none", children: displayTemp }),
          /* @__PURE__ */ jsx36("span", { className: "text-[10px] text-muted-foreground truncate", children: desc }),
          /* @__PURE__ */ jsx36("span", { className: "text-[10px] text-muted-foreground/70", children: t("homepage.feelsLike", { temperature: displayFeels }) })
        ] })
      ] }),
      /* @__PURE__ */ jsxs36("div", { className: "flex items-center gap-1", children: [
        /* @__PURE__ */ jsx36(
          Thermometer,
          {
            size: 10,
            className: "text-muted-foreground/60 shrink-0"
          }
        ),
        /* @__PURE__ */ jsx36("span", { className: "text-[11px] font-semibold text-foreground truncate", children: cityName })
      ] }),
      showForecast && data.weather.length >= 3 && /* @__PURE__ */ jsx36("div", { className: "flex gap-1 border-t border-border pt-2 mt-auto shrink-0", children: data.weather.slice(0, 3).map((day, i) => {
        const hourly = day.hourly[4] ?? day.hourly[0];
        const minC = Number(day.mintempC);
        const maxC = Number(day.maxtempC);
        const lo = unit === "F" ? `${celsiusToF(minC)}\xB0` : `${minC}\xB0`;
        const hi = unit === "F" ? `${celsiusToF(maxC)}\xB0` : `${maxC}\xB0`;
        const dayLabel = i === 0 ? "Today" : i === 1 ? "Tmrw" : "+2";
        return /* @__PURE__ */ jsxs36(
          "div",
          {
            className: "flex-1 flex flex-col items-center gap-0.5",
            children: [
              /* @__PURE__ */ jsx36("span", { className: "text-[9px] text-muted-foreground/70", children: dayLabel }),
              weatherIcon(hourly?.weatherCode ?? "113", 12),
              /* @__PURE__ */ jsx36("span", { className: "text-[9px] text-foreground", children: hi }),
              /* @__PURE__ */ jsx36("span", { className: "text-[9px] text-muted-foreground/60", children: lo })
            ]
          },
          i
        );
      }) })
    ] })
  ] });
}
registerWidget({
  id: "weather",
  name: "Weather",
  description: "Live weather for any location",
  category: "info",
  icon: /* @__PURE__ */ jsx36(Sun, { size: 14 }),
  defaultConfig: { location: "", unit: "C", showForecast: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: WeatherWidget
});

// src/frontend/widgets/IframeWidget.tsx
import { useEffect as useEffect5, useState as useState6 } from "react";
import { useTranslation as useTranslation34 } from "@termix-ssh/plugin-sdk/frontend";
import { NativeView, WidgetTitle as WidgetTitle5 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx37, jsxs as jsxs37 } from "react/jsx-runtime";
var GrantedView = NativeView;
function IframeWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation34();
  const { url } = config;
  const [grant, setGrant] = useState6(null);
  const [failed, setFailed] = useState6(false);
  useEffect5(() => {
    setGrant(null);
    setFailed(false);
    if (!url) return;
    let live = true;
    openEmbeddedPage(widget.id).then((next) => {
      if (live) setGrant(next);
    }).catch(() => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [url, widget.id]);
  if (!url || failed) {
    return /* @__PURE__ */ jsxs37("div", { className: "flex flex-col items-center justify-center w-full h-full gap-2 text-muted-foreground/50", children: [
      /* @__PURE__ */ jsx37(Globe, { size: 24 }),
      /* @__PURE__ */ jsx37("span", { className: "text-xs", children: t(failed ? "homepage.embedFailed" : "homepage.configureUrl") })
    ] });
  }
  return /* @__PURE__ */ jsxs37("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx37(WidgetTitle5, { title: widget.title, icon: /* @__PURE__ */ jsx37(Globe, { size: 11 }) }),
    /* @__PURE__ */ jsxs37("div", { className: "relative flex-1", children: [
      grant && /* @__PURE__ */ jsx37(GrantedView, { grant, className: "w-full h-full" }, grant),
      isReadOnly && /* @__PURE__ */ jsx37("div", { className: "absolute inset-0 pointer-events-none" })
    ] })
  ] });
}
registerWidget({
  id: "iframe_embed",
  name: "iFrame Embed",
  description: "Embed any URL in an iframe",
  category: "info",
  icon: /* @__PURE__ */ jsx37(Globe, { size: 14 }),
  defaultConfig: { url: "", scrolling: true },
  defaultSize: { w: GRID_SIZE * 14, h: GRID_SIZE * 12 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: IframeWidget
});

// src/frontend/widgets/RssFeedWidget.tsx
import { useEffect as useEffect6, useState as useState7 } from "react";
import { usePluginApi as usePluginApi2, useTranslation as useTranslation35 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle6, LoadingState as LoadingState2 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx38, jsxs as jsxs38 } from "react/jsx-runtime";
function formatDate(dateStr) {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    const diffMs = Date.now() - d.getTime();
    const diffH = Math.floor(diffMs / 36e5);
    if (diffH < 1) return "just now";
    if (diffH < 24) return `${diffH}h ago`;
    const diffD = Math.floor(diffH / 24);
    if (diffD < 7) return `${diffD}d ago`;
    return d.toLocaleDateString(void 0, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}
function RssFeedWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation35();
  const api2 = usePluginApi2();
  const { feedUrl, maxItems, showDescription } = config;
  const [items, setItems] = useState7([]);
  const [error, setError] = useState7(false);
  const [loading, setLoading] = useState7(false);
  useEffect6(() => {
    if (!feedUrl) return;
    let cancelled = false;
    const fetchFeed = async () => {
      try {
        setLoading(true);
        setError(false);
        const res = await api2.get("/rss", {
          params: { url: feedUrl, max: maxItems ?? 10 }
        });
        if (!cancelled) setItems(res.data);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchFeed();
    return () => {
      cancelled = true;
    };
  }, [feedUrl, maxItems]);
  if (!feedUrl) {
    return /* @__PURE__ */ jsxs38("div", { className: "flex flex-col items-center justify-center w-full h-full gap-2 text-muted-foreground/50", children: [
      /* @__PURE__ */ jsx38(Rss, { size: 24 }),
      /* @__PURE__ */ jsx38("span", { className: "text-xs", children: t("homepage.rssNoFeedUrl") })
    ] });
  }
  if (loading && items.length === 0) {
    return /* @__PURE__ */ jsx38(LoadingState2, { compact: true, label: t("common.loading") });
  }
  if (error) {
    return /* @__PURE__ */ jsx38("div", { className: "flex items-center justify-center w-full h-full text-xs text-destructive/70 p-3 text-center", children: t("homepage.rssLoadError") });
  }
  return /* @__PURE__ */ jsxs38("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx38(
      WidgetTitle6,
      {
        title: widget.title || t("homepage.widgetRssName"),
        icon: /* @__PURE__ */ jsx38(Rss, { size: 11 })
      }
    ),
    /* @__PURE__ */ jsx38("div", { className: "flex-1 overflow-y-auto", children: items.length === 0 ? /* @__PURE__ */ jsx38("div", { className: "flex items-center justify-center h-full text-xs text-muted-foreground/50", children: t("homepage.rssNoItems") }) : items.map((item, i) => /* @__PURE__ */ jsx38("div", { className: "border-b border-border/60 last:border-0", children: /* @__PURE__ */ jsxs38(
      "a",
      {
        href: item.link,
        target: "_blank",
        rel: "noopener noreferrer",
        className: `flex flex-col px-3 py-2 gap-0.5 hover:bg-muted/40 transition-colors no-underline ${isReadOnly ? "pointer-events-none" : ""}`,
        children: [
          /* @__PURE__ */ jsxs38("div", { className: "flex items-start justify-between gap-2", children: [
            /* @__PURE__ */ jsx38("span", { className: "text-xs font-medium text-foreground line-clamp-2 leading-snug flex-1", children: item.title }),
            /* @__PURE__ */ jsx38(
              ExternalLink,
              {
                size: 9,
                className: "text-muted-foreground/40 shrink-0 mt-0.5"
              }
            )
          ] }),
          showDescription && item.description && /* @__PURE__ */ jsx38("span", { className: "text-[10px] text-muted-foreground/70 line-clamp-2", children: item.description.replace(/<[^>]+>/g, "") }),
          item.pubDate && /* @__PURE__ */ jsx38("span", { className: "text-[9px] text-muted-foreground/50", children: formatDate(item.pubDate) })
        ]
      }
    ) }, i)) })
  ] });
}
registerWidget({
  id: "rss_feed",
  name: "RSS Feed",
  description: "Display items from an RSS or Atom feed",
  category: "links",
  icon: /* @__PURE__ */ jsx38(Rss, { size: 14 }),
  defaultConfig: { feedUrl: "", maxItems: 10, showDescription: false },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 10 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: RssFeedWidget
});

// src/frontend/widgets/HostGridWidget.tsx
import {
  useTranslation as useTranslation36,
  useHostStatus as useHostStatus2,
  useHosts as useHosts5
} from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle7,
  StatusDot,
  LoadingState as LoadingState3
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx39, jsxs as jsxs39 } from "react/jsx-runtime";
function HostDot({ status }) {
  return /* @__PURE__ */ jsx39(StatusDot, { state: status, className: "size-1.5" });
}
function HostGridRow({
  host,
  showIp
}) {
  const status = useHostStatus2(Number(host.id));
  return /* @__PURE__ */ jsxs39("div", { className: "flex items-center gap-1.5 p-1.5 bg-muted/30 border border-border/40 overflow-hidden", children: [
    /* @__PURE__ */ jsx39(HostDot, { status: status?.status ?? "unknown" }),
    /* @__PURE__ */ jsxs39("div", { className: "flex flex-col min-w-0", children: [
      /* @__PURE__ */ jsx39("span", { className: "text-[10px] font-medium text-foreground truncate", children: host.name }),
      showIp && /* @__PURE__ */ jsx39("span", { className: "text-[9px] text-muted-foreground truncate", children: host.ip })
    ] })
  ] });
}
function HostGridWidget({
  widget,
  config
}) {
  const { t } = useTranslation36();
  const { hostIds, showIp, columns } = config;
  const { hosts: allHosts, loaded: loaded2 } = useHosts5();
  const hosts = hostIds.length > 0 ? allHosts.filter((h) => hostIds.includes(Number(h.id))) : allHosts;
  if (!loaded2) {
    return /* @__PURE__ */ jsx39(LoadingState3, { compact: true, label: t("common.loading") });
  }
  if (hosts.length === 0) {
    return /* @__PURE__ */ jsx39("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noHosts") });
  }
  const gridCols = columns === 2 ? "grid-cols-2" : columns === 3 ? "grid-cols-3" : "grid-cols-4";
  return /* @__PURE__ */ jsxs39("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx39(WidgetTitle7, { title: widget.title, icon: /* @__PURE__ */ jsx39(LayoutGrid, { size: 11 }) }),
    /* @__PURE__ */ jsx39(
      "div",
      {
        className: `grid ${gridCols} gap-1.5 p-2 flex-1 content-start overflow-auto`,
        children: hosts.map((host) => /* @__PURE__ */ jsx39(HostGridRow, { host, showIp }, String(host.id)))
      }
    )
  ] });
}
registerWidget({
  id: "host_grid",
  name: "Host Grid",
  description: "Live status overview grid for all your SSH hosts",
  category: "monitoring",
  icon: /* @__PURE__ */ jsx39(LayoutGrid, { size: 14 }),
  defaultConfig: { hostIds: [], showIp: false, columns: 3 },
  defaultSize: { w: GRID_SIZE * 12, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: HostGridWidget
});

// src/frontend/widgets/PingStatusWidget.tsx
import { useEffect as useEffect7, useState as useState8 } from "react";
import { usePluginApi as usePluginApi3, useTranslation as useTranslation37 } from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle8,
  runVisibleInterval as runVisibleInterval2,
  StatusDot as StatusDot2
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx40, jsxs as jsxs40 } from "react/jsx-runtime";
function PingDot({ ok, pending }) {
  return /* @__PURE__ */ jsx40(StatusDot2, { tone: pending ? "idle" : ok ? "ok" : "bad" });
}
function PingStatusWidget({
  widget,
  config
}) {
  const { t } = useTranslation37();
  const api2 = usePluginApi3();
  const { urls, refreshInterval, showLatency } = config;
  const [results, setResults] = useState8({});
  const [pending, setPending] = useState8({});
  const fetchAll = async () => {
    if (urls.length === 0) return;
    const newPending = {};
    urls.forEach((u) => {
      newPending[u.url] = true;
    });
    setPending(newPending);
    await Promise.all(
      urls.map(async (u) => {
        try {
          const res = await api2.get("/ping", { params: { url: u.url } });
          const r = res.data;
          setResults((prev) => ({ ...prev, [u.url]: r }));
        } catch {
          setResults((prev) => ({
            ...prev,
            [u.url]: { ok: false, statusCode: null, latencyMs: 0 }
          }));
        } finally {
          setPending((prev) => ({ ...prev, [u.url]: false }));
        }
      })
    );
  };
  const interval = Math.max(10, refreshInterval || 30);
  useEffect7(() => {
    fetchAll();
    return runVisibleInterval2(() => {
      void fetchAll();
    }, interval * 1e3);
  }, [JSON.stringify(urls), interval]);
  if (urls.length === 0) {
    return /* @__PURE__ */ jsx40("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noPingUrls") });
  }
  return /* @__PURE__ */ jsxs40("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx40(
      WidgetTitle8,
      {
        title: widget.title || t("homepage.widgetPingStatusName"),
        icon: /* @__PURE__ */ jsx40(Wifi, { size: 11 })
      }
    ),
    /* @__PURE__ */ jsx40("div", { className: "flex-1 overflow-auto", children: urls.map((u) => {
      const r = results[u.url];
      const isPending = pending[u.url] ?? false;
      return /* @__PURE__ */ jsxs40(
        "div",
        {
          className: "flex items-center gap-2 px-2 py-1.5 border-b border-border/30",
          children: [
            /* @__PURE__ */ jsx40(PingDot, { ok: r?.ok ?? null, pending: isPending }),
            /* @__PURE__ */ jsxs40("div", { className: "flex flex-col min-w-0 flex-1", children: [
              /* @__PURE__ */ jsx40("span", { className: "text-[10px] font-medium text-foreground truncate", children: u.label || u.url }),
              r && /* @__PURE__ */ jsx40("span", { className: "text-[9px] text-muted-foreground", children: r.statusCode ?? (r.ok ? "OK" : "ERR") })
            ] }),
            showLatency && r && r.latencyMs > 0 && /* @__PURE__ */ jsxs40("span", { className: "text-[9px] text-muted-foreground shrink-0 tabular-nums", children: [
              r.latencyMs,
              "ms"
            ] })
          ]
        },
        u.url
      );
    }) })
  ] });
}
registerWidget({
  id: "ping_status",
  name: "Ping Status",
  description: "Check if URLs or services are reachable",
  category: "monitoring",
  icon: /* @__PURE__ */ jsx40(Wifi, { size: 14 }),
  defaultConfig: { urls: [], refreshInterval: 30, showLatency: true },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 2 },
  component: PingStatusWidget
});

// src/frontend/widgets/RecentActivityWidget.tsx
import { useEffect as useEffect8, useState as useState9 } from "react";
import {
  useTranslation as useTranslation38,
  activityTarget
} from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle9,
  getRecentActivity,
  runVisibleInterval as runVisibleInterval3,
  LoadingState as LoadingState4
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx41, jsxs as jsxs41 } from "react/jsx-runtime";
function relativeTime(ts) {
  const diff = Date.now() - new Date(ts).getTime();
  const m = Math.floor(diff / 6e4);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
function ActivityIcon({ type }) {
  const Icon2 = activityTarget(type)?.icon ?? Activity;
  return /* @__PURE__ */ jsx41(Icon2, { className: "size-2.5 shrink-0 text-accent-brand" });
}
function RecentActivityWidget({
  widget,
  config
}) {
  const { t } = useTranslation38();
  const { maxItems, filterTypes, showTimestamp } = config;
  const [items, setItems] = useState9([]);
  const [loading, setLoading] = useState9(true);
  const fetchData = async () => {
    try {
      const data = await getRecentActivity(maxItems * 3);
      const filtered = filterTypes.length > 0 ? data.filter((i) => filterTypes.includes(i.type)) : data;
      setItems(filtered.slice(0, maxItems));
    } catch {
    } finally {
      setLoading(false);
    }
  };
  useEffect8(() => {
    fetchData();
    return runVisibleInterval3(() => {
      void fetchData();
    }, 6e4);
  }, [maxItems, filterTypes.join(",")]);
  if (loading) {
    return /* @__PURE__ */ jsx41(LoadingState4, { compact: true, label: t("common.loading") });
  }
  if (items.length === 0) {
    return /* @__PURE__ */ jsx41("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noActivity") });
  }
  return /* @__PURE__ */ jsxs41("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx41(
      WidgetTitle9,
      {
        title: widget.title || t("homepage.widgetRecentActivityName"),
        icon: /* @__PURE__ */ jsx41(Activity, { size: 11 })
      }
    ),
    /* @__PURE__ */ jsx41("div", { className: "flex-1 overflow-auto", children: items.map((item) => /* @__PURE__ */ jsxs41(
      "div",
      {
        className: "flex items-center gap-2 px-2 py-1.5 border-b border-border/30",
        children: [
          /* @__PURE__ */ jsx41(ActivityIcon, { type: item.type }),
          /* @__PURE__ */ jsxs41("div", { className: "flex flex-col min-w-0 flex-1", children: [
            /* @__PURE__ */ jsx41("span", { className: "text-[10px] font-medium text-foreground truncate", children: item.hostName }),
            /* @__PURE__ */ jsx41("span", { className: "text-[9px] text-muted-foreground capitalize", children: item.type.replace("_", " ") })
          ] }),
          showTimestamp && /* @__PURE__ */ jsx41("span", { className: "text-[9px] text-muted-foreground shrink-0", children: relativeTime(item.timestamp) })
        ]
      },
      item.id
    )) })
  ] });
}
registerWidget({
  id: "recent_activity",
  name: "Recent Activity",
  description: "Shows recent terminal, Docker, file, and tunnel activity",
  category: "system",
  icon: /* @__PURE__ */ jsx41(Activity, { size: 14 }),
  defaultConfig: { maxItems: 10, filterTypes: [], showTimestamp: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 9 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: RecentActivityWidget
});

// src/frontend/widgets/TermixUptimeWidget.tsx
import { useEffect as useEffect9, useState as useState10, useRef as useRef3 } from "react";
import { useTranslation as useTranslation39 } from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle10,
  getUptime,
  runVisibleInterval as runVisibleInterval4,
  LoadingState as LoadingState5
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx42, jsxs as jsxs42 } from "react/jsx-runtime";
function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const secs = Math.floor(seconds % 60);
  return { days, hours, minutes, secs };
}
function TermixUptimeWidget({
  widget,
  config
}) {
  const { t } = useTranslation39();
  const { showDetailed } = config;
  const [seconds, setSeconds] = useState10(null);
  const [error, setError] = useState10(false);
  const baseRef = useRef3(null);
  const startRef = useRef3(Date.now());
  useEffect9(() => {
    getUptime().then((info) => {
      baseRef.current = info.uptimeSeconds;
      startRef.current = Date.now();
      setSeconds(info.uptimeSeconds);
    }).catch(() => setError(true));
    return runVisibleInterval4(() => {
      if (baseRef.current !== null) {
        const elapsed = (Date.now() - startRef.current) / 1e3;
        setSeconds(Math.floor(baseRef.current + elapsed));
      }
    }, 1e3);
  }, []);
  if (error) {
    return /* @__PURE__ */ jsx42("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.uptimeUnavailable") });
  }
  if (seconds === null) {
    return /* @__PURE__ */ jsx42(LoadingState5, { compact: true, label: t("common.loading") });
  }
  const { days, hours, minutes, secs } = formatUptime(seconds);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
  return /* @__PURE__ */ jsxs42("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx42(WidgetTitle10, { title: widget.title, icon: /* @__PURE__ */ jsx42(Clock4, { size: 11 }) }),
    /* @__PURE__ */ jsxs42("div", { className: "flex flex-col items-center justify-center flex-1 gap-1 p-2", children: [
      /* @__PURE__ */ jsx42(Clock4, { size: 14, className: "text-muted-foreground" }),
      /* @__PURE__ */ jsxs42("div", { className: "flex items-baseline gap-1 flex-wrap justify-center", children: [
        days > 0 && /* @__PURE__ */ jsxs42(
          "span",
          {
            className: "text-xl font-bold tabular-nums",
            style: { color: accent },
            children: [
              days,
              /* @__PURE__ */ jsx42("span", { className: "text-xs font-normal text-muted-foreground ml-0.5", children: "d" })
            ]
          }
        ),
        /* @__PURE__ */ jsxs42(
          "span",
          {
            className: "text-xl font-bold tabular-nums",
            style: { color: accent },
            children: [
              String(hours).padStart(2, "0"),
              /* @__PURE__ */ jsx42("span", { className: "text-xs font-normal text-muted-foreground ml-0.5", children: "h" })
            ]
          }
        ),
        /* @__PURE__ */ jsxs42(
          "span",
          {
            className: "text-xl font-bold tabular-nums",
            style: { color: accent },
            children: [
              String(minutes).padStart(2, "0"),
              /* @__PURE__ */ jsx42("span", { className: "text-xs font-normal text-muted-foreground ml-0.5", children: "m" })
            ]
          }
        ),
        showDetailed && /* @__PURE__ */ jsxs42(
          "span",
          {
            className: "text-xl font-bold tabular-nums",
            style: { color: accent },
            children: [
              String(secs).padStart(2, "0"),
              /* @__PURE__ */ jsx42("span", { className: "text-xs font-normal text-muted-foreground ml-0.5", children: "s" })
            ]
          }
        )
      ] }),
      /* @__PURE__ */ jsx42("span", { className: "text-[10px] text-muted-foreground", children: t("homepage.uptimeLabel") })
    ] })
  ] });
}
registerWidget({
  id: "termix_uptime",
  name: "Termix Uptime",
  description: "Shows how long the Termix server has been running",
  category: "system",
  icon: /* @__PURE__ */ jsx42(Clock4, { size: 14 }),
  defaultConfig: { showDetailed: false },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 4 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 2 },
  component: TermixUptimeWidget
});

// src/frontend/widgets/SystemOverviewWidget.tsx
import { useEffect as useEffect10, useState as useState11 } from "react";
import { useTranslation as useTranslation40 } from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle11,
  getDatabaseHealth,
  getUptime as getUptime2,
  getVersionInfo,
  runVisibleInterval as runVisibleInterval5
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx43, jsxs as jsxs43 } from "react/jsx-runtime";
function InfoRow({ label, value, valueColor }) {
  if (!value) return null;
  return /* @__PURE__ */ jsxs43("div", { className: "flex justify-between text-[10px] gap-2", children: [
    /* @__PURE__ */ jsx43("span", { className: "text-muted-foreground shrink-0", children: label }),
    /* @__PURE__ */ jsx43(
      "span",
      {
        className: "text-foreground truncate text-right font-medium",
        style: valueColor ? { color: valueColor } : void 0,
        children: value
      }
    )
  ] });
}
function SystemOverviewWidget({
  widget,
  config
}) {
  const { t } = useTranslation40();
  const { showVersion, showDbHealth, showUptime } = config;
  const [version, setVersion] = useState11(null);
  const [updateAvailable, setUpdateAvailable] = useState11(false);
  const [dbStatus, setDbStatus] = useState11(null);
  const [uptimeFormatted, setUptimeFormatted] = useState11(null);
  const fetchData = async () => {
    try {
      if (showVersion) {
        const info = await getVersionInfo();
        setVersion(info?.localVersion ?? null);
        setUpdateAvailable(info?.status === "requires_update");
      }
      if (showDbHealth) {
        const health = await getDatabaseHealth();
        setDbStatus(health?.status ?? "unknown");
      }
      if (showUptime) {
        const up = await getUptime2();
        setUptimeFormatted(up.formatted);
      }
    } catch {
    }
  };
  useEffect10(() => {
    fetchData();
    return runVisibleInterval5(() => {
      void fetchData();
    }, 3e5);
  }, [showVersion, showDbHealth, showUptime]);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
  return /* @__PURE__ */ jsxs43("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx43(
      WidgetTitle11,
      {
        title: widget.title,
        icon: /* @__PURE__ */ jsx43(Server, { size: 11 }),
        fallback: "Termix"
      }
    ),
    /* @__PURE__ */ jsxs43("div", { className: "flex flex-col gap-1.5 p-3 flex-1 overflow-auto", children: [
      showVersion && /* @__PURE__ */ jsx43(
        InfoRow,
        {
          label: t("homepage.overviewVersion"),
          value: version ?? t("common.loading"),
          valueColor: updateAvailable ? "#f97316" : void 0
        }
      ),
      showVersion && updateAvailable && /* @__PURE__ */ jsx43(
        InfoRow,
        {
          label: t("homepage.overviewUpdateLabel"),
          value: t("homepage.overviewUpdateAvailable"),
          valueColor: "#f97316"
        }
      ),
      showDbHealth && /* @__PURE__ */ jsx43(
        InfoRow,
        {
          label: t("homepage.overviewDatabase"),
          value: dbStatus ? dbStatus.toUpperCase() : t("common.loading"),
          valueColor: dbStatus === "ok" || dbStatus === "healthy" ? accent : dbStatus ? "#ef4444" : void 0
        }
      ),
      showUptime && /* @__PURE__ */ jsx43(
        InfoRow,
        {
          label: t("homepage.overviewUptime"),
          value: uptimeFormatted ?? t("common.loading")
        }
      )
    ] })
  ] });
}
registerWidget({
  id: "system_overview",
  name: "System Overview",
  description: "Termix version, database health, and uptime at a glance",
  category: "system",
  icon: /* @__PURE__ */ jsx43(Server, { size: 14 }),
  defaultConfig: { showVersion: true, showDbHealth: true, showUptime: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: SystemOverviewWidget
});

// src/frontend/widgets/SshTerminalWidget.tsx
import { useState as useState12, useRef as useRef4, useEffect as useEffect11 } from "react";
import {
  useTranslation as useTranslation41,
  useHost as useHost2
} from "@termix-ssh/plugin-sdk/frontend";
import { PluginComponent, WidgetTitle as WidgetTitle12 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx44, jsxs as jsxs44 } from "react/jsx-runtime";
function SshTerminalWidget({
  widget,
  config
}) {
  const { t } = useTranslation41();
  const host = useHost2(config.hostId || void 0);
  const [started, setStarted] = useState12(false);
  const terminalRef = useRef4(null);
  const terminalWrapRef = useRef4(null);
  useEffect11(() => {
    const el = terminalWrapRef.current;
    if (!el || !started) return;
    const stopWheel = (e) => e.stopPropagation();
    el.addEventListener("wheel", stopWheel, { capture: true, passive: true });
    return () => el.removeEventListener("wheel", stopWheel, { capture: true });
  }, [started]);
  useEffect11(() => {
    if (!started) return;
    const blurOnOutsideClick = (e) => {
      if (!terminalWrapRef.current?.contains(e.target)) {
        const textarea = terminalWrapRef.current?.querySelector("textarea");
        textarea?.blur();
      }
    };
    document.addEventListener("mousedown", blurOnOutsideClick, {
      capture: true
    });
    return () => document.removeEventListener("mousedown", blurOnOutsideClick, {
      capture: true
    });
  }, [started]);
  useEffect11(() => {
    if (host && config.autoConnect) setStarted(true);
  }, [host, config.autoConnect]);
  if (!config.hostId) {
    return /* @__PURE__ */ jsxs44("div", { className: "flex flex-col items-center justify-center w-full h-full gap-2 text-muted-foreground/60", children: [
      /* @__PURE__ */ jsx44(Terminal, { size: 20 }),
      /* @__PURE__ */ jsx44("span", { className: "text-xs", children: t("homepage.sshTerminalNoHost") })
    ] });
  }
  if (!host) {
    return /* @__PURE__ */ jsx44("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground/60", children: t("homepage.sshTerminalNoHost") });
  }
  const hostConfig = {
    id: Number(host.id),
    ip: host.ip,
    port: host.sshPort ?? host.port ?? 22,
    username: host.username,
    authType: host.authType
  };
  if (!started) {
    return /* @__PURE__ */ jsxs44(
      "div",
      {
        className: "flex flex-col items-center justify-center w-full h-full gap-3",
        onMouseDown: (e) => e.stopPropagation(),
        children: [
          /* @__PURE__ */ jsxs44("div", { className: "flex flex-col items-center gap-1", children: [
            /* @__PURE__ */ jsx44(Terminal, { size: 16, className: "text-muted-foreground/60" }),
            /* @__PURE__ */ jsx44("span", { className: "text-xs font-medium text-foreground", children: host.name || host.ip }),
            /* @__PURE__ */ jsxs44("span", { className: "text-[10px] text-muted-foreground/50", children: [
              host.username,
              "@",
              host.ip
            ] })
          ] }),
          /* @__PURE__ */ jsxs44(
            "button",
            {
              className: "flex h-8 items-center gap-1.5 border border-accent-brand/40 px-3 text-xs font-medium text-accent-brand transition-colors hover:bg-accent-brand/10",
              onClick: () => setStarted(true),
              children: [
                /* @__PURE__ */ jsx44(Play, { size: 11 }),
                t("homepage.sshTerminalConnect")
              ]
            }
          )
        ]
      }
    );
  }
  return /* @__PURE__ */ jsxs44(
    "div",
    {
      ref: terminalWrapRef,
      className: "flex flex-col w-full h-full overflow-hidden",
      onMouseDown: (e) => e.stopPropagation(),
      children: [
        /* @__PURE__ */ jsx44(WidgetTitle12, { title: widget.title, icon: /* @__PURE__ */ jsx44(Terminal, { size: 11 }) }),
        /* @__PURE__ */ jsx44("div", { className: "flex-1 overflow-hidden", children: /* @__PURE__ */ jsx44(
          PluginComponent,
          {
            id: "terminal.view",
            handleRef: terminalRef,
            hostConfig,
            isVisible: true,
            showTitle: false,
            splitScreen: false,
            disableAutoFocus: true,
            onClose: () => setStarted(false)
          }
        ) })
      ]
    }
  );
}
registerWidget({
  id: "ssh_terminal",
  name: "SSH Terminal",
  description: "An inline SSH terminal connected to a configured host",
  category: "system",
  icon: /* @__PURE__ */ jsx44(Terminal, { size: 14 }),
  defaultConfig: {
    hostId: 0,
    autoConnect: false
  },
  defaultSize: { w: GRID_SIZE * 16, h: GRID_SIZE * 12 },
  minSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 6 },
  component: SshTerminalWidget
});

// src/frontend/widgets/QuickConnectWidget.tsx
import {
  useTranslation as useTranslation42,
  useHostActions as useHostActions2,
  useHostStatus as useHostStatus3,
  useHosts as useHosts6,
  useTabs
} from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle13,
  StatusDot as StatusDot3,
  LoadingState as LoadingState6
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx45, jsxs as jsxs45 } from "react/jsx-runtime";
function HostDot2({ hostId }) {
  const status = useHostStatus3(hostId);
  return /* @__PURE__ */ jsx45(StatusDot3, { state: status?.status, className: "size-1.5" });
}
function QuickConnectWidget({
  widget,
  config
}) {
  const { t } = useTranslation42();
  const { hosts: allHosts, loaded: loaded2 } = useHosts6();
  const tabs = useTabs();
  const targets = quickConnectTargets(useHostActions2());
  const hosts = config.hostIds.length > 0 ? allHosts.filter((h) => config.hostIds.includes(Number(h.id))) : allHosts;
  const types = config.connectionTypes.length > 0 ? config.connectionTypes : targets.slice(0, 2).map((target) => target.type);
  if (!loaded2) {
    return /* @__PURE__ */ jsx45(LoadingState6, { compact: true, label: t("common.loading") });
  }
  if (hosts.length === 0) {
    return /* @__PURE__ */ jsxs45("div", { className: "flex flex-col items-center justify-center w-full h-full gap-2 text-muted-foreground/60", children: [
      /* @__PURE__ */ jsx45(Zap, { size: 18 }),
      /* @__PURE__ */ jsx45("span", { className: "text-xs", children: t("homepage.noHosts") })
    ] });
  }
  return /* @__PURE__ */ jsxs45("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx45(WidgetTitle13, { title: widget.title, icon: /* @__PURE__ */ jsx45(Zap, { size: 11 }) }),
    /* @__PURE__ */ jsx45("div", { className: "flex-1 overflow-y-auto p-2 flex flex-col gap-1", children: hosts.map((host) => {
      const availableTypes = types.flatMap((type) => {
        const target = targets.find((item) => item.type === type);
        return target && target.enabled(host) ? [target] : [];
      });
      if (availableTypes.length === 0) return null;
      return /* @__PURE__ */ jsxs45(
        "div",
        {
          className: `flex items-center gap-2 py-1.5 border-b border-border/20 last:border-0 ${config.layout === "grid" ? "flex-col items-start" : ""}`,
          children: [
            /* @__PURE__ */ jsxs45("div", { className: "flex items-center gap-1.5 flex-1 min-w-0", children: [
              config.showStatus && /* @__PURE__ */ jsx45(HostDot2, { hostId: Number(host.id) }),
              /* @__PURE__ */ jsx45("span", { className: "text-xs font-medium text-foreground truncate", children: host.name || host.ip })
            ] }),
            /* @__PURE__ */ jsx45("div", { className: "flex items-center gap-1 shrink-0 flex-wrap", children: availableTypes.map((target) => /* @__PURE__ */ jsx45(
              "button",
              {
                title: t(target.labelKey, target.type),
                onMouseDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  e.stopPropagation();
                  tabs.connectHost(host, target.type);
                },
                className: "p-1.5 text-muted-foreground hover:text-accent-brand hover:bg-accent-brand/10 transition-colors border border-transparent hover:border-accent-brand/20",
                children: /* @__PURE__ */ jsx45(target.icon, { size: 12 })
              },
              target.type
            )) })
          ]
        },
        String(host.id)
      );
    }) })
  ] });
}
registerWidget({
  id: "quick_connect",
  name: "Quick Connect",
  description: "Launch terminal, files, docker, tunnels, and more for your hosts",
  category: "system",
  icon: /* @__PURE__ */ jsx45(Zap, { size: 14 }),
  defaultConfig: {
    hostIds: [],
    connectionTypes: [],
    showStatus: true,
    layout: "list"
  },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: QuickConnectWidget
});

// src/frontend/widgets/CalendarWidget.tsx
import { useState as useState13, useEffect as useEffect12 } from "react";
import { useTranslation as useTranslation43 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle14, runVisibleInterval as runVisibleInterval6 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx46, jsxs as jsxs46 } from "react/jsx-runtime";
function getMonthData(year, month, startOnMonday) {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const offset = startOnMonday ? firstDay === 0 ? 6 : firstDay - 1 : firstDay;
  return { daysInMonth, offset };
}
function CalendarWidget({
  widget,
  config
}) {
  const { t } = useTranslation43();
  const { startOnMonday } = config;
  const [now, setNow] = useState13(/* @__PURE__ */ new Date());
  const [viewYear, setViewYear] = useState13(now.getFullYear());
  const [viewMonth, setViewMonth] = useState13(now.getMonth());
  useEffect12(() => {
    return runVisibleInterval6(() => setNow(/* @__PURE__ */ new Date()), 6e4);
  }, []);
  const { daysInMonth, offset } = getMonthData(
    viewYear,
    viewMonth,
    startOnMonday
  );
  const today = now;
  const isCurrentMonth = viewYear === today.getFullYear() && viewMonth === today.getMonth();
  const dayNames = startOnMonday ? [
    t("homepage.calMon"),
    t("homepage.calTue"),
    t("homepage.calWed"),
    t("homepage.calThu"),
    t("homepage.calFri"),
    t("homepage.calSat"),
    t("homepage.calSun")
  ] : [
    t("homepage.calSun"),
    t("homepage.calMon"),
    t("homepage.calTue"),
    t("homepage.calWed"),
    t("homepage.calThu"),
    t("homepage.calFri"),
    t("homepage.calSat")
  ];
  const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric"
  }).format(new Date(viewYear, viewMonth, 1));
  const cells = [
    ...Array(offset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1)
  ];
  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else setViewMonth((m) => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else setViewMonth((m) => m + 1);
  };
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
  return /* @__PURE__ */ jsxs46("div", { className: "flex flex-col w-full h-full overflow-hidden select-none", children: [
    /* @__PURE__ */ jsx46(WidgetTitle14, { title: widget.title, icon: /* @__PURE__ */ jsx46(CalendarDays, { size: 11 }) }),
    /* @__PURE__ */ jsxs46("div", { className: "flex flex-col flex-1 p-2 gap-1 overflow-hidden", children: [
      /* @__PURE__ */ jsxs46("div", { className: "flex items-center justify-between shrink-0", children: [
        /* @__PURE__ */ jsx46(
          "button",
          {
            onClick: prevMonth,
            className: "p-0.5 text-muted-foreground hover:text-foreground transition-colors",
            children: /* @__PURE__ */ jsx46(ChevronLeft, { size: 12 })
          }
        ),
        /* @__PURE__ */ jsx46("span", { className: "text-[10px] font-semibold text-foreground", children: monthLabel }),
        /* @__PURE__ */ jsx46(
          "button",
          {
            onClick: nextMonth,
            className: "p-0.5 text-muted-foreground hover:text-foreground transition-colors",
            children: /* @__PURE__ */ jsx46(ChevronRight, { size: 12 })
          }
        )
      ] }),
      /* @__PURE__ */ jsx46("div", { className: "grid grid-cols-7 gap-0 shrink-0", children: dayNames.map((d) => /* @__PURE__ */ jsx46(
        "div",
        {
          className: "text-center text-[8px] font-semibold text-muted-foreground/70 uppercase py-0.5",
          children: d
        },
        d
      )) }),
      /* @__PURE__ */ jsx46("div", { className: "grid grid-cols-7 gap-0 flex-1 content-start", children: cells.map((day, i) => {
        if (day === null) return /* @__PURE__ */ jsx46("div", {}, `e-${i}`);
        const isToday = isCurrentMonth && day === today.getDate();
        return /* @__PURE__ */ jsx46(
          "div",
          {
            className: "flex items-center justify-center aspect-square",
            children: /* @__PURE__ */ jsx46(
              "span",
              {
                className: "text-[9px] font-medium w-5 h-5 flex items-center justify-center rounded-full",
                style: isToday ? { background: accent, color: "#fff" } : { color: "var(--text-primary, currentColor)" },
                children: day
              }
            )
          },
          `d-${day}`
        );
      }) })
    ] })
  ] });
}
registerWidget({
  id: "calendar",
  name: "Calendar",
  description: "A month calendar with today highlighted",
  category: "info",
  icon: /* @__PURE__ */ jsx46(CalendarDays, { size: 14 }),
  defaultConfig: { startOnMonday: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 9 },
  minSize: { w: GRID_SIZE * 7, h: GRID_SIZE * 7 },
  component: CalendarWidget
});

// src/frontend/widgets/CountdownWidget.tsx
import { useEffect as useEffect13, useState as useState14 } from "react";
import { useTranslation as useTranslation44 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle15 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx47, jsxs as jsxs47 } from "react/jsx-runtime";
function getAccentColor5() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
function decompose(ms) {
  const total = Math.max(0, Math.floor(ms / 1e3));
  const days = Math.floor(total / 86400);
  const hours = Math.floor(total % 86400 / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  return { days, hours, minutes, seconds };
}
function UnitBlock({ value, label }) {
  const accent = getAccentColor5();
  return /* @__PURE__ */ jsxs47("div", { className: "flex flex-col items-center gap-0.5", children: [
    /* @__PURE__ */ jsx47(
      "span",
      {
        className: "text-2xl font-bold tabular-nums leading-none",
        style: { color: accent },
        children: String(value).padStart(2, "0")
      }
    ),
    /* @__PURE__ */ jsx47("span", { className: "text-[9px] text-muted-foreground uppercase tracking-wider", children: label })
  ] });
}
function CountdownWidget({
  widget,
  config
}) {
  const { t } = useTranslation44();
  const { targetDate, label, showDays, showHours } = config;
  const [remaining, setRemaining] = useState14(0);
  const [past, setPast] = useState14(false);
  useEffect13(() => {
    const update = () => {
      const diff = new Date(targetDate).getTime() - Date.now();
      if (diff <= 0) {
        setRemaining(0);
        setPast(true);
      } else {
        setRemaining(diff);
        setPast(false);
      }
    };
    update();
    let intervalId = null;
    const start = () => {
      if (intervalId !== null) return;
      intervalId = setInterval(update, 1e3);
    };
    const stop = () => {
      if (intervalId === null) return;
      clearInterval(intervalId);
      intervalId = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stop();
        return;
      }
      update();
      start();
    };
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [targetDate]);
  const titleBar = /* @__PURE__ */ jsx47(WidgetTitle15, { title: widget.title, icon: /* @__PURE__ */ jsx47(Timer, { size: 11 }) });
  if (!targetDate) {
    return /* @__PURE__ */ jsxs47("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
      titleBar,
      /* @__PURE__ */ jsx47("div", { className: "flex items-center justify-center flex-1 text-xs text-muted-foreground", children: t("homepage.countdownNoDate") })
    ] });
  }
  if (past) {
    return /* @__PURE__ */ jsxs47("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
      titleBar,
      /* @__PURE__ */ jsxs47("div", { className: "flex flex-col items-center justify-center flex-1 gap-1", children: [
        /* @__PURE__ */ jsx47(Timer, { size: 16, className: "text-muted-foreground" }),
        /* @__PURE__ */ jsx47("span", { className: "text-xs text-muted-foreground", children: t("homepage.countdownPast") }),
        label && /* @__PURE__ */ jsx47("span", { className: "text-[10px] text-muted-foreground/60", children: label })
      ] })
    ] });
  }
  const { days, hours, minutes, seconds } = decompose(remaining);
  return /* @__PURE__ */ jsxs47("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    titleBar,
    /* @__PURE__ */ jsxs47("div", { className: "flex flex-col items-center justify-center flex-1 gap-2 p-2", children: [
      label && /* @__PURE__ */ jsx47("span", { className: "text-[10px] font-semibold text-muted-foreground uppercase tracking-wider", children: label }),
      /* @__PURE__ */ jsxs47("div", { className: "flex items-center gap-3 flex-wrap justify-center", children: [
        showDays && /* @__PURE__ */ jsx47(UnitBlock, { value: days, label: t("homepage.countdownDays") }),
        showHours && /* @__PURE__ */ jsx47(UnitBlock, { value: hours, label: t("homepage.countdownHours") }),
        /* @__PURE__ */ jsx47(UnitBlock, { value: minutes, label: t("homepage.countdownMinutes") }),
        /* @__PURE__ */ jsx47(UnitBlock, { value: seconds, label: t("homepage.countdownSeconds") })
      ] })
    ] })
  ] });
}
registerWidget({
  id: "countdown",
  name: "Countdown",
  description: "Counts down to a target date and time",
  category: "info",
  icon: /* @__PURE__ */ jsx47(Timer, { size: 14 }),
  defaultConfig: { targetDate: "", label: "", showDays: true, showHours: true },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 5 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: CountdownWidget
});

// src/frontend/widgets/SearchBarWidget.tsx
import { useRef as useRef5, useState as useState15 } from "react";
import { useTranslation as useTranslation45 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle16 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx48, jsxs as jsxs48 } from "react/jsx-runtime";
var ENGINE_URLS = {
  google: "https://www.google.com/search?q={q}",
  duckduckgo: "https://duckduckgo.com/?q={q}",
  bing: "https://www.bing.com/search?q={q}",
  custom: ""
};
var ENGINE_LABELS = {
  google: "Google",
  duckduckgo: "DuckDuckGo",
  bing: "Bing",
  custom: "Custom"
};
function buildUrl(engine, customUrl, query) {
  const template = engine === "custom" ? customUrl ?? "" : ENGINE_URLS[engine];
  return template.replace("{q}", encodeURIComponent(query));
}
function SearchBarWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation45();
  const { engine, customUrl, placeholder, openInNewTab } = config;
  const [query, setQuery] = useState15("");
  const inputRef = useRef5(null);
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    const url = buildUrl(engine, customUrl, query.trim());
    if (!url) return;
    if (openInNewTab) window.open(url, "_blank", "noopener,noreferrer");
    else window.location.href = url;
    setQuery("");
  };
  return /* @__PURE__ */ jsxs48("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx48(WidgetTitle16, { title: widget.title, icon: /* @__PURE__ */ jsx48(Search, { size: 11 }) }),
    /* @__PURE__ */ jsxs48(
      "form",
      {
        onSubmit: handleSubmit,
        className: "flex items-center gap-1.5 flex-1 px-2",
        onMouseDown: (e) => e.stopPropagation(),
        children: [
          /* @__PURE__ */ jsx48(Search, { size: 12, className: "text-muted-foreground shrink-0" }),
          /* @__PURE__ */ jsx48(
            "input",
            {
              ref: inputRef,
              type: "search",
              value: query,
              onChange: (e) => setQuery(e.target.value),
              placeholder: placeholder || `${t("homepage.searchPlaceholder")} ${ENGINE_LABELS[engine]}...`,
              disabled: isReadOnly,
              className: "flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/60 outline-none border-none min-w-0"
            }
          ),
          query.trim() && /* @__PURE__ */ jsx48(
            "button",
            {
              type: "submit",
              className: "shrink-0 text-[10px] font-medium text-accent-brand hover:opacity-80 transition-opacity",
              children: t("homepage.searchGo")
            }
          )
        ]
      }
    )
  ] });
}
registerWidget({
  id: "search_bar",
  name: "Search Bar",
  description: "Quick search with Google, DuckDuckGo, Bing, or a custom engine",
  category: "info",
  icon: /* @__PURE__ */ jsx48(Search, { size: 14 }),
  defaultConfig: { engine: "google", openInNewTab: true },
  defaultSize: { w: GRID_SIZE * 12, h: GRID_SIZE * 3 },
  minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 2 },
  component: SearchBarWidget
});

// src/frontend/widgets/TextBannerWidget.tsx
import { useTranslation as useTranslation46 } from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx49 } from "react/jsx-runtime";
var FONT_SIZE_MAP = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
  xl: "text-xl"
};
var FONT_WEIGHT_MAP = {
  normal: "font-normal",
  semibold: "font-semibold",
  bold: "font-bold"
};
var TEXT_ALIGN_MAP = {
  left: "text-left",
  center: "text-center",
  right: "text-right"
};
function TextBannerWidget({ config }) {
  const { t } = useTranslation46();
  const { text, fontSize, textAlign, fontWeight, backgroundColor } = config;
  return /* @__PURE__ */ jsx49(
    "div",
    {
      className: `flex items-center w-full h-full px-3 py-2 overflow-hidden ${FONT_SIZE_MAP[fontSize]} ${FONT_WEIGHT_MAP[fontWeight]} ${TEXT_ALIGN_MAP[textAlign]}`,
      style: backgroundColor ? { background: backgroundColor } : void 0,
      children: /* @__PURE__ */ jsx49("span", { className: "whitespace-pre-wrap break-words w-full text-foreground leading-tight", children: text || t("homepage.bannerTextPlaceholder") })
    }
  );
}
registerWidget({
  id: "text_banner",
  name: "Text Banner",
  description: "A styled text label for sections and headings",
  category: "info",
  icon: /* @__PURE__ */ jsx49(Type, { size: 14 }),
  defaultConfig: {
    text: "",
    fontSize: "lg",
    textAlign: "center",
    fontWeight: "semibold"
  },
  defaultSize: { w: GRID_SIZE * 14, h: GRID_SIZE * 3 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 2 },
  component: TextBannerWidget
});

// src/frontend/widgets/ImageWidget.tsx
import { useState as useState16, useRef as useRef6 } from "react";
import { useTranslation as useTranslation47 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle17 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx50, jsxs as jsxs49 } from "react/jsx-runtime";
var FIT_MAP = {
  contain: "object-contain",
  cover: "object-cover",
  fill: "object-fill"
};
function ImageWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation47();
  const { imageUrl, fit, alt, linkUrl } = config;
  const [failed, setFailed] = useState16(false);
  const src = useRemoteImage(imageUrl);
  const mouseDownRef = useRef6(null);
  const titleBar = widget.title ? /* @__PURE__ */ jsx50(WidgetTitle17, { title: widget.title, icon: /* @__PURE__ */ jsx50(Image, { size: 11 }) }) : null;
  const content = /* @__PURE__ */ jsxs49("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    titleBar,
    /* @__PURE__ */ jsx50("div", { className: "flex-1 flex items-center justify-center overflow-hidden", children: src && !failed ? /* @__PURE__ */ jsx50(
      "img",
      {
        src,
        alt: alt ?? "",
        className: `w-full h-full ${FIT_MAP[fit]}`,
        onError: () => setFailed(true)
      }
    ) : /* @__PURE__ */ jsxs49("div", { className: "flex flex-col items-center gap-1 text-muted-foreground/40", children: [
      /* @__PURE__ */ jsx50(Image, { size: 24 }),
      /* @__PURE__ */ jsx50("span", { className: "text-[10px]", children: t("homepage.noImage") })
    ] }) })
  ] });
  if (isReadOnly || !linkUrl) return content;
  return /* @__PURE__ */ jsx50(
    "a",
    {
      href: linkUrl,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "block w-full h-full",
      onMouseDown: (e) => {
        mouseDownRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e) => {
        const s = mouseDownRef.current;
        if (s && (Math.abs(e.clientX - s.x) > 4 || Math.abs(e.clientY - s.y) > 4))
          e.preventDefault();
        mouseDownRef.current = null;
      },
      children: content
    }
  );
}
registerWidget({
  id: "image_widget",
  name: "Image",
  description: "Display any image from a URL",
  category: "info",
  icon: /* @__PURE__ */ jsx50(Image, { size: 14 }),
  defaultConfig: { imageUrl: "", fit: "contain" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ImageWidget
});

// src/frontend/widgets/MarkdownNotesWidget.tsx
import { useState as useState17, useCallback } from "react";
import { WidgetTitle as WidgetTitle18 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx51, jsxs as jsxs50 } from "react/jsx-runtime";
function renderMarkdown(src) {
  return src.split("\n").map((line) => {
    if (/^### /.test(line))
      return `<h3 class="text-[11px] font-bold mt-2 mb-0.5 text-foreground">${esc(line.slice(4))}</h3>`;
    if (/^## /.test(line))
      return `<h2 class="text-xs font-bold mt-2 mb-0.5 text-foreground">${esc(line.slice(3))}</h2>`;
    if (/^# /.test(line))
      return `<h1 class="text-sm font-bold mt-2 mb-0.5 text-foreground">${esc(line.slice(2))}</h1>`;
    if (/^- /.test(line))
      return `<li class="text-[10px] ml-3 list-disc text-foreground">${inlineFormat(line.slice(2))}</li>`;
    if (/^\d+\. /.test(line))
      return `<li class="text-[10px] ml-3 list-decimal text-foreground">${inlineFormat(line.replace(/^\d+\. /, ""))}</li>`;
    if (line.trim() === "") return "<br/>";
    return `<p class="text-[10px] text-foreground leading-relaxed">${inlineFormat(line)}</p>`;
  }).join("");
}
function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function inlineFormat(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>").replace(
    /`(.+?)`/g,
    '<code class="bg-muted px-0.5 font-mono text-[9px]">$1</code>'
  );
}
function MarkdownNotesWidget({
  widget,
  config,
  isReadOnly,
  onConfigUpdate
}) {
  const { content, backgroundColor, renderMarkdown: doRender } = config;
  const [editing, setEditing] = useState17(false);
  const [draft, setDraft] = useState17(content);
  const commitEdit = useCallback(async () => {
    setEditing(false);
    if (draft === content) return;
    try {
      await updateHomepageItem(widget.id, {
        config: { ...config, content: draft }
      });
      onConfigUpdate?.({ ...config, content: draft });
    } catch {
    }
  }, [draft, content, widget.id, config, onConfigUpdate]);
  return /* @__PURE__ */ jsxs50(
    "div",
    {
      className: "flex flex-col w-full h-full overflow-hidden",
      style: backgroundColor ? { background: backgroundColor } : void 0,
      children: [
        /* @__PURE__ */ jsx51(WidgetTitle18, { title: widget.title, icon: /* @__PURE__ */ jsx51(FileText, { size: 11 }) }),
        /* @__PURE__ */ jsx51("div", { className: "flex-1 overflow-auto p-2 relative", children: editing ? /* @__PURE__ */ jsx51(
          "textarea",
          {
            autoFocus: true,
            value: draft,
            onChange: (e) => setDraft(e.target.value),
            onBlur: commitEdit,
            onMouseDown: (e) => e.stopPropagation(),
            className: "w-full h-full bg-transparent text-[10px] text-foreground resize-none outline-none border-none leading-relaxed",
            style: { minHeight: "100%" }
          }
        ) : doRender ? /* @__PURE__ */ jsx51(
          "div",
          {
            className: "text-[10px] leading-relaxed cursor-text",
            onDoubleClick: () => {
              if (!isReadOnly) setEditing(true);
            },
            dangerouslySetInnerHTML: { __html: renderMarkdown(content || "") }
          }
        ) : /* @__PURE__ */ jsx51(
          "pre",
          {
            className: "text-[10px] text-foreground leading-relaxed whitespace-pre-wrap break-words font-sans cursor-text",
            onDoubleClick: () => {
              if (!isReadOnly) setEditing(true);
            },
            children: content
          }
        ) })
      ]
    }
  );
}
registerWidget({
  id: "markdown_notes",
  name: "Markdown Notes",
  description: "Notes with optional Markdown rendering and inline editing",
  category: "info",
  icon: /* @__PURE__ */ jsx51(FileText, { size: 14 }),
  defaultConfig: { content: "", renderMarkdown: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 3 },
  component: MarkdownNotesWidget
});

// src/frontend/widgets/CustomApiWidget.tsx
import { useEffect as useEffect14, useState as useState18 } from "react";
import { usePluginApi as usePluginApi4, useTranslation as useTranslation48 } from "@termix-ssh/plugin-sdk/frontend";
import {
  WidgetTitle as WidgetTitle19,
  runVisibleInterval as runVisibleInterval7,
  LoadingState as LoadingState7
} from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx52, jsxs as jsxs51 } from "react/jsx-runtime";
function resolvePath(obj, path) {
  return path.split(".").reduce((acc, key) => {
    if (acc && typeof acc === "object")
      return acc[key];
    return void 0;
  }, obj);
}
function resolveArray(obj, path) {
  if (!path) {
    if (Array.isArray(obj)) return obj;
    return null;
  }
  const val = resolvePath(obj, path);
  return Array.isArray(val) ? val : null;
}
function CustomApiWidget({
  widget,
  config
}) {
  const { t } = useTranslation48();
  const api2 = usePluginApi4();
  const {
    url,
    displayField,
    label,
    unit,
    refreshInterval,
    displayMode,
    jsonPath
  } = config;
  const [data, setData] = useState18(null);
  const [error, setError] = useState18(false);
  const [loading, setLoading] = useState18(true);
  const interval = Math.max(10, refreshInterval || 60);
  const fetchData = async () => {
    if (!url) return;
    try {
      const res = await api2.get("/proxy", { params: { url, ttl: interval } });
      setData(res.data);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };
  useEffect14(() => {
    fetchData();
    return runVisibleInterval7(() => {
      void fetchData();
    }, interval * 1e3);
  }, [url, interval]);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
  if (!url) {
    return /* @__PURE__ */ jsx52("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.customApiNoUrl") });
  }
  if (loading) {
    return /* @__PURE__ */ jsx52(LoadingState7, { compact: true, label: t("common.loading") });
  }
  if (error) {
    return /* @__PURE__ */ jsx52("div", { className: "flex items-center justify-center w-full h-full text-xs text-red-400", children: t("homepage.customApiError") });
  }
  const titleBar = /* @__PURE__ */ jsx52(WidgetTitle19, { title: widget.title, icon: /* @__PURE__ */ jsx52(Braces, { size: 11 }) });
  if (displayMode === "value") {
    const val = displayField ? resolvePath(data, displayField) : data;
    const display = typeof val === "object" ? JSON.stringify(val) : String(val ?? "-");
    return /* @__PURE__ */ jsxs51("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
      titleBar,
      /* @__PURE__ */ jsxs51("div", { className: "flex flex-col items-center justify-center flex-1 gap-1 p-2", children: [
        label && /* @__PURE__ */ jsx52("span", { className: "text-[10px] text-muted-foreground uppercase tracking-wider", children: label }),
        /* @__PURE__ */ jsx52(
          "span",
          {
            className: "text-2xl font-bold tabular-nums",
            style: { color: accent },
            children: display
          }
        ),
        unit && /* @__PURE__ */ jsx52("span", { className: "text-[10px] text-muted-foreground", children: unit })
      ] })
    ] });
  }
  if (displayMode === "table") {
    const arr = resolveArray(data, jsonPath);
    if (!arr) {
      return /* @__PURE__ */ jsx52("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.customApiNotArray") });
    }
    return /* @__PURE__ */ jsxs51("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
      titleBar,
      /* @__PURE__ */ jsx52("div", { className: "flex-1 overflow-auto p-2", children: /* @__PURE__ */ jsx52("table", { className: "w-full text-[9px]", children: /* @__PURE__ */ jsx52("tbody", { children: arr.slice(0, 50).map((row, i) => {
        if (typeof row !== "object" || row === null) {
          return /* @__PURE__ */ jsx52("tr", { children: /* @__PURE__ */ jsx52("td", { className: "py-0.5 pr-2 text-foreground", children: String(row) }) }, i);
        }
        return /* @__PURE__ */ jsx52("tr", { className: "border-b border-border/30", children: Object.entries(row).slice(0, 4).map(([k, v]) => /* @__PURE__ */ jsxs51("td", { className: "py-0.5 pr-2", children: [
          /* @__PURE__ */ jsxs51("span", { className: "text-muted-foreground", children: [
            k,
            ": "
          ] }),
          /* @__PURE__ */ jsx52("span", { className: "text-foreground", children: String(v ?? "") })
        ] }, k)) }, i);
      }) }) }) })
    ] });
  }
  return /* @__PURE__ */ jsxs51("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    titleBar,
    /* @__PURE__ */ jsx52("div", { className: "flex-1 overflow-auto p-2", children: /* @__PURE__ */ jsx52("pre", { className: "text-[9px] text-foreground whitespace-pre-wrap break-all leading-relaxed font-mono", children: JSON.stringify(data, null, 2) }) })
  ] });
}
registerWidget({
  id: "custom_api",
  name: "Custom API",
  description: "Fetch and display data from any JSON API",
  category: "info",
  icon: /* @__PURE__ */ jsx52(Braces, { size: 14 }),
  defaultConfig: { url: "", refreshInterval: 60, displayMode: "value" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: CustomApiWidget
});

// src/frontend/widgets/ServiceGridWidget.tsx
import { useTranslation as useTranslation49 } from "@termix-ssh/plugin-sdk/frontend";
import { useRef as useRef7, useState as useState19, useEffect as useEffect15 } from "react";
import { WidgetTitle as WidgetTitle20 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx53, jsxs as jsxs52 } from "react/jsx-runtime";
function getAccentColor6() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
}
function getFaviconUrl2(url) {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}
var ICON_SIZE_MAP = { sm: 16, md: 24, lg: 32 };
function ServiceTile({
  item,
  iconSize,
  showLabels,
  isReadOnly
}) {
  const [imgFailed, setImgFailed] = useState19(false);
  const mouseDownRef = useRef7(null);
  useEffect15(() => {
    setImgFailed(false);
  }, [item.imageUrl, item.url]);
  const accent = item.accentColor || getAccentColor6();
  const imageUrl = item.imageUrl || (item.url ? getFaviconUrl2(item.url) : null);
  const imageSrc = useRemoteImage(imageUrl);
  const content = /* @__PURE__ */ jsxs52(
    "div",
    {
      className: "group flex flex-col items-center justify-center gap-1 p-1.5 w-full h-full border border-border/40 border-t-2 hover:bg-muted/40 transition-colors overflow-hidden",
      style: { borderTopColor: `${accent}60`, background: "var(--color-card)" },
      children: [
        imageSrc && !imgFailed ? /* @__PURE__ */ jsx53(
          "img",
          {
            src: imageSrc,
            alt: "",
            style: { width: iconSize, height: iconSize },
            className: "object-contain shrink-0",
            onError: () => setImgFailed(true)
          }
        ) : /* @__PURE__ */ jsx53(
          ExternalLink,
          {
            size: iconSize * 0.6,
            className: "text-accent-brand shrink-0"
          }
        ),
        showLabels && /* @__PURE__ */ jsx53("span", { className: "text-[9px] font-medium text-foreground text-center truncate w-full leading-tight", children: item.label || item.url })
      ]
    }
  );
  if (isReadOnly || !item.url) return content;
  return /* @__PURE__ */ jsx53(
    "a",
    {
      href: item.url,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "block w-full h-full no-underline",
      onMouseDown: (e) => {
        mouseDownRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e) => {
        const s = mouseDownRef.current;
        if (s && (Math.abs(e.clientX - s.x) > 4 || Math.abs(e.clientY - s.y) > 4))
          e.preventDefault();
        mouseDownRef.current = null;
      },
      children: content
    }
  );
}
function ServiceGridWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation49();
  const { services, columns, showLabels, iconSize } = config;
  if (services.length === 0) {
    return /* @__PURE__ */ jsx53("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noServices") });
  }
  const gridCols = columns === 2 ? "grid-cols-2" : columns === 3 ? "grid-cols-3" : "grid-cols-4";
  const size = ICON_SIZE_MAP[iconSize];
  return /* @__PURE__ */ jsxs52("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx53(WidgetTitle20, { title: widget.title, icon: /* @__PURE__ */ jsx53(Grid3x3, { size: 11 }) }),
    /* @__PURE__ */ jsx53(
      "div",
      {
        className: `grid ${gridCols} gap-1.5 p-1.5 flex-1 overflow-auto content-start`,
        children: services.map((s, i) => /* @__PURE__ */ jsx53(
          ServiceTile,
          {
            item: s,
            iconSize: size,
            showLabels,
            isReadOnly
          },
          i
        ))
      }
    )
  ] });
}
registerWidget({
  id: "service_grid",
  name: "Service Grid",
  description: "A grid of service tiles with icons and links",
  category: "links",
  icon: /* @__PURE__ */ jsx53(Grid3x3, { size: 14 }),
  defaultConfig: { services: [], columns: 3, showLabels: true, iconSize: "md" },
  defaultSize: { w: GRID_SIZE * 14, h: GRID_SIZE * 10 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 4 },
  component: ServiceGridWidget
});

// src/frontend/widgets/DashboardLinksWidget.tsx
import { useEffect as useEffect16, useState as useState20, useRef as useRef8 } from "react";
import { usePluginApi as usePluginApi5, useTranslation as useTranslation50 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle21, LoadingState as LoadingState8 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx54, jsxs as jsxs53 } from "react/jsx-runtime";
function getFaviconUrl3(url) {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=32&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}
function LinkTile({
  link,
  showIcons,
  isReadOnly
}) {
  const [imgFailed, setImgFailed] = useState20(false);
  const mouseDownRef = useRef8(null);
  const faviconUrl = showIcons ? getFaviconUrl3(link.url) : null;
  const faviconSrc = useRemoteImage(faviconUrl);
  const content = /* @__PURE__ */ jsxs53("div", { className: "group flex items-center gap-2 px-2 py-1.5 hover:bg-muted/40 transition-colors overflow-hidden border-b border-border/30", children: [
    showIcons && (faviconSrc && !imgFailed ? /* @__PURE__ */ jsx54(
      "img",
      {
        src: faviconSrc,
        alt: "",
        className: "w-4 h-4 shrink-0 object-contain",
        onError: () => setImgFailed(true)
      }
    ) : /* @__PURE__ */ jsx54(ExternalLink, { size: 12, className: "shrink-0 text-muted-foreground" })),
    /* @__PURE__ */ jsx54("span", { className: "text-[10px] font-medium text-foreground truncate flex-1", children: link.label })
  ] });
  if (isReadOnly || !link.url) return content;
  return /* @__PURE__ */ jsx54(
    "a",
    {
      href: link.url,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "block no-underline",
      onMouseDown: (e) => {
        mouseDownRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e) => {
        const s = mouseDownRef.current;
        if (s && (Math.abs(e.clientX - s.x) > 4 || Math.abs(e.clientY - s.y) > 4))
          e.preventDefault();
        mouseDownRef.current = null;
      },
      children: content
    }
  );
}
function DashboardLinksWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation50();
  const api2 = usePluginApi5();
  const { showIcons, columns, maxItems } = config;
  const [links, setLinks] = useState20([]);
  const [loading, setLoading] = useState20(true);
  useEffect16(() => {
    api2.get("/service-links").then((res) => {
      const data = res.data;
      setLinks(maxItems ? data.slice(0, maxItems) : data);
    }).catch(() => {
    }).finally(() => setLoading(false));
  }, [maxItems]);
  if (loading) return /* @__PURE__ */ jsx54(LoadingState8, { compact: true, label: t("common.loading") });
  if (links.length === 0)
    return /* @__PURE__ */ jsx54("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noDashboardLinks") });
  const colClass = columns === 1 ? "grid-cols-1" : columns === 2 ? "grid-cols-2" : "grid-cols-3";
  return /* @__PURE__ */ jsxs53("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx54(WidgetTitle21, { title: widget.title, icon: /* @__PURE__ */ jsx54(Link, { size: 11 }) }),
    /* @__PURE__ */ jsx54("div", { className: `grid ${colClass} flex-1 overflow-auto content-start`, children: links.map((link) => /* @__PURE__ */ jsx54(
      LinkTile,
      {
        link,
        showIcons,
        isReadOnly
      },
      link.id
    )) })
  ] });
}
registerWidget({
  id: "dashboard_links",
  name: "Dashboard Links",
  description: "Shows your saved dashboard service links",
  category: "links",
  icon: /* @__PURE__ */ jsx54(Link, { size: 14 }),
  defaultConfig: { showIcons: true, columns: 1 },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: DashboardLinksWidget
});

// src/frontend/widgets/SearchLinksWidget.tsx
import { useState as useState21 } from "react";
import { useTranslation as useTranslation51 } from "@termix-ssh/plugin-sdk/frontend";
import { WidgetTitle as WidgetTitle22 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx55, jsxs as jsxs54 } from "react/jsx-runtime";
function SearchLinksWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation51();
  const { shortcuts } = config;
  const [activeIdx, setActiveIdx] = useState21(null);
  const [query, setQuery] = useState21("");
  const handleOpen = (shortcut) => {
    if (!query.trim()) return;
    const url = shortcut.queryTemplate.replace(
      "{q}",
      encodeURIComponent(query.trim())
    );
    window.open(url, "_blank", "noopener,noreferrer");
    setQuery("");
    setActiveIdx(null);
  };
  const handleButtonClick = (i) => {
    if (isReadOnly) return;
    if (activeIdx === i) {
      setActiveIdx(null);
      setQuery("");
    } else {
      setActiveIdx(i);
      setQuery("");
    }
  };
  if (shortcuts.length === 0) {
    return /* @__PURE__ */ jsx55("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noSearchShortcuts") });
  }
  return /* @__PURE__ */ jsxs54("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx55(WidgetTitle22, { title: widget.title, icon: /* @__PURE__ */ jsx55(SearchCode, { size: 11 }) }),
    /* @__PURE__ */ jsxs54("div", { className: "flex flex-col flex-1 p-2 gap-1.5 overflow-auto", children: [
      /* @__PURE__ */ jsx55("div", { className: "flex flex-wrap gap-1.5", children: shortcuts.map((s, i) => {
        const accent = s.accentColor || getComputedStyle(document.documentElement).getPropertyValue("--accent-brand").trim() || "#f59145";
        const isActive = activeIdx === i;
        return /* @__PURE__ */ jsxs54(
          "button",
          {
            onClick: () => handleButtonClick(i),
            className: "flex items-center gap-1 px-2 py-1 text-[10px] font-medium border transition-colors",
            style: isActive ? { background: accent, borderColor: accent, color: "#fff" } : {
              borderColor: `${accent}50`,
              color: "var(--text-primary, currentColor)"
            },
            children: [
              s.icon && /* @__PURE__ */ jsx55("span", { className: "text-xs", children: s.icon }),
              s.label
            ]
          },
          i
        );
      }) }),
      activeIdx !== null && /* @__PURE__ */ jsxs54(
        "form",
        {
          onSubmit: (e) => {
            e.preventDefault();
            handleOpen(shortcuts[activeIdx]);
          },
          className: "flex items-center gap-1.5 border border-border/60 px-2 py-1",
          onMouseDown: (e) => e.stopPropagation(),
          children: [
            /* @__PURE__ */ jsx55(
              "input",
              {
                autoFocus: true,
                type: "text",
                value: query,
                onChange: (e) => setQuery(e.target.value),
                placeholder: t("homepage.searchQueryPlaceholder"),
                className: "flex-1 bg-transparent text-[10px] text-foreground placeholder:text-muted-foreground/60 outline-none border-none"
              }
            ),
            /* @__PURE__ */ jsx55(
              "button",
              {
                type: "submit",
                className: "text-[9px] font-medium text-accent-brand hover:opacity-80",
                children: t("homepage.searchGo")
              }
            )
          ]
        }
      )
    ] })
  ] });
}
registerWidget({
  id: "search_links",
  name: "Search Shortcuts",
  description: "Quick buttons to search different engines",
  category: "links",
  icon: /* @__PURE__ */ jsx55(SearchCode, { size: 14 }),
  defaultConfig: { shortcuts: [] },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: SearchLinksWidget
});

// src/frontend/widgets/LinkTreeWidget.tsx
import { useTranslation as useTranslation52 } from "@termix-ssh/plugin-sdk/frontend";
import { useRef as useRef9 } from "react";
import { WidgetTitle as WidgetTitle23 } from "@termix-ssh/plugin-sdk/ui";
import { jsx as jsx56, jsxs as jsxs55 } from "react/jsx-runtime";
function TreeLink({
  link,
  compact,
  isReadOnly
}) {
  const mouseDownRef = useRef9(null);
  const content = /* @__PURE__ */ jsxs55(
    "div",
    {
      className: `group flex items-center gap-1.5 ${compact ? "py-0.5" : "py-1"} pl-2 pr-1 hover:bg-muted/40 transition-colors overflow-hidden`,
      children: [
        /* @__PURE__ */ jsx56(
          ExternalLink,
          {
            size: 9,
            className: "shrink-0 text-muted-foreground group-hover:text-accent-brand transition-colors"
          }
        ),
        /* @__PURE__ */ jsxs55("div", { className: "flex flex-col min-w-0", children: [
          /* @__PURE__ */ jsx56("span", { className: "text-[10px] font-medium text-foreground truncate", children: link.label }),
          !compact && link.description && /* @__PURE__ */ jsx56("span", { className: "text-[9px] text-muted-foreground truncate", children: link.description })
        ] })
      ]
    }
  );
  if (isReadOnly || !link.url) return content;
  return /* @__PURE__ */ jsx56(
    "a",
    {
      href: link.url,
      target: "_blank",
      rel: "noopener noreferrer",
      className: "block no-underline",
      onMouseDown: (e) => {
        mouseDownRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e) => {
        const s = mouseDownRef.current;
        if (s && (Math.abs(e.clientX - s.x) > 4 || Math.abs(e.clientY - s.y) > 4))
          e.preventDefault();
        mouseDownRef.current = null;
      },
      children: content
    }
  );
}
function LinkTreeWidget({
  widget,
  config,
  isReadOnly
}) {
  const { t } = useTranslation52();
  const { sections, compact } = config;
  if (sections.length === 0) {
    return /* @__PURE__ */ jsx56("div", { className: "flex items-center justify-center w-full h-full text-xs text-muted-foreground", children: t("homepage.noSections") });
  }
  return /* @__PURE__ */ jsxs55("div", { className: "flex flex-col w-full h-full overflow-hidden", children: [
    /* @__PURE__ */ jsx56(WidgetTitle23, { title: widget.title, icon: /* @__PURE__ */ jsx56(List, { size: 11 }) }),
    /* @__PURE__ */ jsx56("div", { className: "flex-1 overflow-auto", children: sections.map((section, si) => /* @__PURE__ */ jsxs55("div", { children: [
      section.heading && /* @__PURE__ */ jsx56("div", { className: "flex items-center gap-1.5 px-2 pt-2 pb-0.5 border-b border-border/30", children: /* @__PURE__ */ jsx56("span", { className: "text-[10px] font-semibold text-muted-foreground uppercase tracking-widest truncate", children: section.heading }) }),
      section.links.map((link, li) => /* @__PURE__ */ jsx56(
        TreeLink,
        {
          link,
          compact,
          isReadOnly
        },
        li
      ))
    ] }, si)) })
  ] });
}
registerWidget({
  id: "link_tree",
  name: "Link Tree",
  description: "Grouped links organized into labeled sections",
  category: "links",
  icon: /* @__PURE__ */ jsx56(List, { size: 14 }),
  defaultConfig: { sections: [], compact: false },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 12 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 4 },
  component: LinkTreeWidget
});

// src/frontend/HomepageGrid.tsx
import { Fragment as Fragment2, jsx as jsx57, jsxs as jsxs56 } from "react/jsx-runtime";
var CATEGORIES = ["links", "info", "system", "monitoring"];
var CATEGORY_LABEL = {
  links: "homepage.categoryLinks",
  info: "homepage.categoryInfo",
  system: "homepage.categorySystem",
  monitoring: "homepage.categoryMonitoring"
};
var SAVE_DELAY = 500;
var defaultSize = (typeId) => getWidgetType(typeId)?.defaultSize ?? {
  w: GRID_SIZE * 8,
  h: GRID_SIZE * 6
};
function WidgetTile({
  widget,
  isReadOnly,
  editing,
  onConfigUpdate
}) {
  useWidgetTypes();
  const Widget = getWidgetType(widget.typeId)?.component;
  return /* @__PURE__ */ jsx57(
    TileFrame,
    {
      bare: true,
      bodyClassName: editing ? "overflow-hidden pt-8" : "overflow-hidden",
      children: Widget ? /* @__PURE__ */ jsx57(
        Widget,
        {
          widget,
          config: widget.config,
          isReadOnly,
          onConfigUpdate
        }
      ) : /* @__PURE__ */ jsx57(PluginViewPlaceholder, { kind: "card", viewId: widget.typeId, compact: true })
    }
  );
}
function HomepageGrid({
  isReadOnly = false,
  chrome = true,
  editMode: editProp,
  onEditMode
}) {
  const { t } = useTranslation53();
  const confirm = useConfirm();
  const types = useWidgetTypes();
  const [widgets, setWidgets] = useState22([]);
  const [slots, setSlots] = useState22([]);
  const [loading, setLoading] = useState22(true);
  const [ownEdit, setOwnEdit] = useState22(false);
  const [pickerOpen, setPickerOpen] = useState22(true);
  const [editing, setEditing] = useState22(null);
  const [dialogKey, setDialogKey] = useState22(0);
  const saveTimer = useRef10(null);
  const editMode = !isReadOnly && (editProp ?? ownEdit);
  const setEditMode = onEditMode ?? setOwnEdit;
  const save = useCallback2((next) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveHomepageLayout(layoutFromSlots(next)).catch(() => {
      });
    }, SAVE_DELAY);
  }, []);
  useEffect17(() => {
    let cancelled = false;
    Promise.all([getHomepageItems(), getHomepageLayout()]).then(([items, row]) => {
      if (cancelled) return;
      const loaded2 = items.map((item) => ({
        id: item.id,
        typeId: item.typeId,
        title: item.title,
        config: JSON.parse(item.config || "{}")
      }));
      const typeOf = new Map(loaded2.map((w) => [w.id, w.typeId]));
      const next = slotsForItems(
        row?.layout,
        loaded2.map((w) => w.id),
        (id) => defaultSize(typeOf.get(id)),
        (id) => typeOf.get(id) === "folder"
      );
      setWidgets(loaded2);
      setSlots(next);
      if (!isReadOnly && row?.layout?.entries?.length && !isGridLayout(row.layout)) {
        saveHomepageLayout(layoutFromSlots(next)).catch(() => {
        });
      }
    }).catch(() => {
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isReadOnly]);
  const byId = useMemo3(
    () => new Map(widgets.map((w) => [String(w.id), w])),
    [widgets]
  );
  const handleSaveEdit = useCallback2(
    async (id, title, config) => {
      try {
        await updateHomepageItem(id, { title, config });
        setWidgets(
          (prev) => prev.map((w) => w.id === id ? { ...w, title, config } : w)
        );
      } catch {
      }
    },
    []
  );
  const handleChange = async (next) => {
    const ids = new Set(next.map((slot) => slot.id));
    const removed = slots.filter((slot) => !ids.has(slot.id));
    if (removed.length > 0) {
      const ok = await confirm({
        title: t("homepage.deleteWidgetConfirm"),
        confirmLabel: t("common.delete")
      });
      if (!ok) return;
      await Promise.all(
        removed.map(
          (slot) => deleteHomepageItem(Number(slot.id)).catch(() => {
          })
        )
      );
      setWidgets((prev) => prev.filter((w) => ids.has(String(w.id))));
    }
    setSlots(next);
    save(next);
  };
  const handleAdd = async (entry) => {
    const typeId = entry.id;
    const typeDef = getWidgetType(typeId);
    if (!typeDef) return;
    try {
      const item = await createHomepageItem({
        typeId,
        config: typeDef.defaultConfig
      });
      setWidgets((prev) => [
        ...prev,
        {
          id: item.id,
          typeId,
          title: item.title,
          config: typeDef.defaultConfig
        }
      ]);
      const next = appendTile2(slots, {
        id: String(item.id),
        w: columnsFor(typeDef.defaultSize.w),
        h: typeDef.defaultSize.h
      });
      setSlots(next);
      save(next);
    } catch {
    }
  };
  const labelOf = useCallback2(
    (type, id) => type ? t(`homepage.widgets.${type.id}.name`, { defaultValue: type.name }) : id,
    [t]
  );
  const pickerEntries = CATEGORIES.flatMap(
    (category) => types.filter((type) => type.category === category).map((type) => ({
      id: type.id,
      title: labelOf(type, type.id),
      description: t(`homepage.widgets.${type.id}.description`, {
        defaultValue: type.description
      }),
      group: t(CATEGORY_LABEL[category]),
      kind: "card",
      icon: type.icon
    }))
  );
  const tileLabel = (id) => {
    const widget = byId.get(id);
    return widget?.title || labelOf(widget && getWidgetType(widget.typeId), id);
  };
  const renderTile = (id) => {
    const widget = byId.get(id);
    if (!widget) return null;
    return /* @__PURE__ */ jsx57(
      WidgetTile,
      {
        widget,
        isReadOnly: isReadOnly || editMode,
        editing: editMode,
        onConfigUpdate: (config) => void handleSaveEdit(widget.id, widget.title, config)
      }
    );
  };
  const body = loading ? /* @__PURE__ */ jsx57(LoadingState9, {}) : /* @__PURE__ */ jsxs56(Fragment2, { children: [
    editMode && /* @__PURE__ */ jsx57(
      TileEditBar,
      {
        onAdd: pickerOpen ? void 0 : () => setPickerOpen(true),
        onDone: () => setEditMode(false)
      }
    ),
    /* @__PURE__ */ jsxs56("div", { className: "flex min-h-0 flex-1", children: [
      /* @__PURE__ */ jsx57("div", { className: "min-h-0 min-w-0 flex-1 overflow-y-auto thin-scrollbar", children: widgets.length === 0 && !editMode ? /* @__PURE__ */ jsx57(EmptyState, { icon: LayoutGrid, title: t("homepage.noWidgets") }) : /* @__PURE__ */ jsx57(
        TileGrid,
        {
          slots,
          editMode,
          renderTile,
          tileLabel,
          onChange: (next) => void handleChange(next),
          onSettings: (id) => {
            const widget = byId.get(id);
            if (!widget) return;
            setEditing(widget);
            setDialogKey((key) => key + 1);
          },
          empty: t("homepage.noWidgets")
        }
      ) }),
      editMode && pickerOpen && /* @__PURE__ */ jsx57(
        TilePicker,
        {
          entries: pickerEntries,
          onAdd: (entry) => void handleAdd(entry),
          onClose: () => setPickerOpen(false)
        }
      )
    ] }),
    /* @__PURE__ */ jsx57(
      WidgetEditDialog,
      {
        widget: editing,
        onSave: handleSaveEdit,
        onClose: () => setEditing(null)
      },
      dialogKey
    )
  ] });
  if (!chrome) {
    return /* @__PURE__ */ jsx57("div", { className: "flex h-full min-h-0 flex-col", children: body });
  }
  return /* @__PURE__ */ jsx57(
    PanelShell,
    {
      icon: /* @__PURE__ */ jsx57(LayoutGrid, { className: "size-4" }),
      title: t("nav.homepage"),
      scroll: false,
      actions: !isReadOnly && /* @__PURE__ */ jsx57(
        Button6,
        {
          variant: "ghost",
          size: "icon-sm",
          title: t("homepage.customize"),
          "aria-label": t("homepage.customize"),
          className: editMode ? "text-accent-brand" : "",
          onClick: () => setEditMode(!editMode),
          children: editMode ? /* @__PURE__ */ jsx57(Check, { className: "size-4" }) : /* @__PURE__ */ jsx57(Pencil, { className: "size-4" })
        }
      ),
      children: body
    }
  );
}

// src/frontend/HomepagePreviewCard.tsx
import {
  useTranslation as useTranslation54
} from "@termix-ssh/plugin-sdk/frontend";
import { jsx as jsx58, jsxs as jsxs57 } from "react/jsx-runtime";
function HomepagePreviewCard({ shell }) {
  const { t } = useTranslation54();
  return /* @__PURE__ */ jsxs57("div", { className: "relative flex h-full w-full flex-col overflow-hidden bg-background", children: [
    /* @__PURE__ */ jsxs57("div", { className: "flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5", children: [
      /* @__PURE__ */ jsx58(LayoutGrid, { className: "size-3 shrink-0 text-muted-foreground" }),
      /* @__PURE__ */ jsx58("span", { className: "truncate text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("homepage.previewTitle") }),
      /* @__PURE__ */ jsx58(
        "button",
        {
          className: "ml-auto text-[10px] text-muted-foreground hover:text-foreground transition-colors",
          onClick: () => shell.openSingletonTab("homepage"),
          children: t("homepage.openFullView")
        }
      )
    ] }),
    /* @__PURE__ */ jsx58("div", { className: "flex-1 relative overflow-hidden", children: /* @__PURE__ */ jsx58(HomepageGrid, { isReadOnly: true, chrome: false }) })
  ] });
}

// src/frontend/ServiceLinksCard.tsx
import { useEffect as useEffect18, useState as useState23 } from "react";
import {
  usePluginApi as usePluginApi6,
  useTranslation as useTranslation55
} from "@termix-ssh/plugin-sdk/frontend";
import { Button as Button7, useConfirm as useConfirm2 } from "@termix-ssh/plugin-sdk/ui";

// src/frontend/url.ts
function normalizeServiceLinkUrl(value) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}
function isValidServiceLinkUrl(value) {
  try {
    const parsed = new URL(normalizeServiceLinkUrl(value));
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

// src/frontend/ServiceLinksCard.tsx
import { jsx as jsx59, jsxs as jsxs58 } from "react/jsx-runtime";
function ServiceLinksCard({ isVisible }) {
  const { t } = useTranslation55();
  const confirm = useConfirm2();
  const api2 = usePluginApi6();
  const [links, setLinks] = useState23([]);
  const [label, setLabel] = useState23("");
  const [url, setUrl] = useState23("");
  const [urlError, setUrlError] = useState23(false);
  const [addError, setAddError] = useState23("");
  const [adding, setAdding] = useState23(false);
  useEffect18(() => {
    if (!isVisible) return;
    api2.get("/service-links").then((res) => setLinks(res.data)).catch(() => {
    });
  }, [isVisible]);
  const handleAdd = async () => {
    const normalizedUrl = normalizeServiceLinkUrl(url);
    if (!isValidServiceLinkUrl(normalizedUrl)) {
      setUrlError(true);
      setAddError("");
      return;
    }
    setUrlError(false);
    setAddError("");
    setAdding(true);
    try {
      const res = await api2.post("/service-links", {
        label: label.trim(),
        url: normalizedUrl
      });
      setLinks((prev) => [...prev, res.data]);
      setLabel("");
      setUrl("");
    } catch (error) {
      setAddError(
        error instanceof Error ? error.message : t("dashboardTab.serviceLinksAddFailed")
      );
    } finally {
      setAdding(false);
    }
  };
  const handleDelete = async (id, name) => {
    const ok = await confirm({
      title: t("dashboardTab.serviceLinksDeleteConfirm", { name }),
      confirmLabel: t("common.delete")
    });
    if (!ok) return;
    await api2.delete(`/service-links/${id}`);
    setLinks((prev) => prev.filter((l) => l.id !== id));
  };
  return /* @__PURE__ */ jsxs58("div", { className: "flex h-full w-full flex-col overflow-hidden bg-background", children: [
    /* @__PURE__ */ jsxs58("div", { className: "flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5", children: [
      /* @__PURE__ */ jsx59(Link, { className: "size-3 shrink-0 text-muted-foreground" }),
      /* @__PURE__ */ jsx59("span", { className: "truncate text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", children: t("dashboardTab.serviceLinksTitle") })
    ] }),
    /* @__PURE__ */ jsxs58("div", { className: "flex flex-col overflow-auto flex-1", children: [
      links.length === 0 && /* @__PURE__ */ jsx59("div", { className: "flex-1 flex items-center justify-center text-xs text-muted-foreground/40 py-4", children: t("dashboardTab.serviceLinksEmpty") }),
      links.map((link) => /* @__PURE__ */ jsxs58(
        "div",
        {
          className: "flex items-center justify-between px-3 py-1.5 border-b border-border/60 last:border-0 hover:bg-muted/50 group/link",
          children: [
            /* @__PURE__ */ jsxs58(
              "a",
              {
                href: link.url,
                target: "_blank",
                rel: "noreferrer noopener",
                className: "flex items-center gap-2 min-w-0 flex-1 hover:text-accent-brand transition-colors",
                children: [
                  /* @__PURE__ */ jsx59(ExternalLink, { className: "size-3 text-muted-foreground shrink-0" }),
                  /* @__PURE__ */ jsx59("span", { className: "text-xs font-semibold truncate", children: link.label }),
                  /* @__PURE__ */ jsx59("span", { className: "text-[10px] text-muted-foreground truncate", children: link.url })
                ]
              }
            ),
            /* @__PURE__ */ jsx59(
              "button",
              {
                onClick: () => void handleDelete(link.id, link.label),
                className: "ml-2 opacity-0 group-hover/link:opacity-100 transition-opacity size-5 flex items-center justify-center hover:text-destructive",
                children: /* @__PURE__ */ jsx59(Trash, { className: "size-3" })
              }
            )
          ]
        },
        link.id
      ))
    ] }),
    /* @__PURE__ */ jsxs58("div", { className: "flex items-center gap-2 px-3 py-2 border-t border-border shrink-0", children: [
      /* @__PURE__ */ jsx59(
        "input",
        {
          type: "text",
          value: label,
          onChange: (e) => setLabel(e.target.value),
          placeholder: t("dashboardTab.serviceLinksLabelPlaceholder"),
          className: "flex-1 min-w-0 text-xs bg-popover border border-border px-2 py-1 focus:outline-none focus:border-accent-brand/60"
        }
      ),
      /* @__PURE__ */ jsx59(
        "input",
        {
          type: "text",
          value: url,
          onChange: (e) => {
            setUrl(e.target.value);
            setUrlError(false);
            setAddError("");
          },
          placeholder: t("dashboardTab.serviceLinksUrlPlaceholder"),
          className: `flex-[2] min-w-0 text-xs bg-transparent border px-2 py-1 focus:outline-none ${urlError ? "border-destructive" : "border-border focus:border-accent-brand/60"}`
        }
      ),
      /* @__PURE__ */ jsx59(
        Button7,
        {
          size: "sm",
          className: "text-xs bg-accent-brand hover:bg-accent-brand/90 text-white h-6 px-2 shrink-0",
          onClick: handleAdd,
          disabled: !label.trim() || !url.trim() || adding,
          children: t("dashboardTab.serviceLinksAdd")
        }
      )
    ] }),
    urlError && /* @__PURE__ */ jsx59("div", { className: "px-4 pb-2 text-[10px] text-destructive shrink-0", children: t("dashboardTab.serviceLinksInvalidUrl") }),
    addError && /* @__PURE__ */ jsx59("div", { className: "px-4 pb-2 text-[10px] text-destructive shrink-0", children: addError })
  ] });
}

// src/frontend/DashboardHomepageView.tsx
import { useState as useState24 } from "react";
import { useTranslation as useTranslation56 } from "@termix-ssh/plugin-sdk/frontend";
import { copyToClipboard } from "@termix-ssh/plugin-sdk/ui";
import { Fragment as Fragment3, jsx as jsx60, jsxs as jsxs59 } from "react/jsx-runtime";
function DashboardHomepageView({
  onOpenSingletonTab
}) {
  const { t } = useTranslation56();
  const [linkCopied, setLinkCopied] = useState24(false);
  const [editing, setEditing] = useState24(false);
  const handleCopyLink = () => {
    void copyToClipboard(`${window.location.origin}?view=homepage`);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
  };
  return /* @__PURE__ */ jsxs59(Fragment3, { children: [
    /* @__PURE__ */ jsxs59("div", { className: "flex items-center justify-between px-3 py-1.5 border-b border-border shrink-0", children: [
      /* @__PURE__ */ jsx60("span", { className: "text-[10px] text-muted-foreground/50 uppercase tracking-widest font-semibold", children: t("nav.homepage") }),
      /* @__PURE__ */ jsxs59("div", { className: "flex items-center gap-3", children: [
        /* @__PURE__ */ jsxs59(
          "button",
          {
            className: "text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1",
            onClick: () => setEditing((on) => !on),
            children: [
              /* @__PURE__ */ jsx60(Pencil, { size: 10 }),
              t("homepage.customize")
            ]
          }
        ),
        /* @__PURE__ */ jsx60(
          "button",
          {
            className: "text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1",
            onClick: handleCopyLink,
            children: linkCopied ? /* @__PURE__ */ jsxs59(Fragment3, { children: [
              /* @__PURE__ */ jsx60(Check, { size: 10, className: "text-accent-brand" }),
              /* @__PURE__ */ jsx60("span", { className: "text-accent-brand", children: t("homepage.linkCopied") })
            ] }) : /* @__PURE__ */ jsxs59(Fragment3, { children: [
              /* @__PURE__ */ jsx60(Link, { size: 10 }),
              t("homepage.copyLink")
            ] })
          }
        ),
        /* @__PURE__ */ jsxs59(
          "button",
          {
            className: "text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1",
            onClick: () => onOpenSingletonTab("homepage"),
            children: [
              /* @__PURE__ */ jsx60(ExternalLink, { size: 10 }),
              t("homepage.openFullView")
            ]
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ jsx60("div", { className: "flex-1 min-h-0 overflow-hidden", children: /* @__PURE__ */ jsx60(
      HomepageGrid,
      {
        chrome: false,
        editMode: editing,
        onEditMode: setEditing
      }
    ) })
  ] });
}

// src/frontend/index.tsx
import { jsx as jsx61 } from "react/jsx-runtime";
function HomepageTab(_props) {
  return /* @__PURE__ */ jsx61(HomepageGrid, {});
}
function HomepageStandalone(_props) {
  return /* @__PURE__ */ jsx61(HomepageGrid, {});
}
function activate(app) {
  setHomepageApi(app.api);
  app.onDispose(() => setHomepageApi(null));
  app.declareActionSlot({
    id: "homepage.hostMetrics",
    accepts: ["data"],
    shapes: ["bars", "stat", "text"],
    rows: "host"
  });
  for (const widget of drainQueuedWidgets()) {
    app.registerExtension(WIDGET_POINT, toExtension(widget));
  }
  app.registerTab("homepage", HomepageTab, {
    icon: LayoutGrid,
    titleKey: "nav.homepage",
    singleton: true,
    hostless: true,
    standalone: HomepageStandalone
  });
  app.registerPaletteEntry({
    id: "homepage.open",
    titleKey: "nav.homepage",
    icon: LayoutGrid,
    keywords: ["homepage", "widgets"],
    scope: "global",
    run: (shell) => shell.openSingletonTab("homepage")
  });
  app.registerDashboardCard({
    id: "service_links",
    titleKey: "dashboard.serviceLinks",
    defaultHeight: 200,
    defaultPanel: "side",
    component: ServiceLinksCard
  });
  app.registerDashboardCard({
    id: "homepage_preview",
    titleKey: "dashboard.homepagePreview",
    defaultHeight: 320,
    component: HomepagePreviewCard
  });
  app.registerSlotContribution("dashboard.secondaryView", {
    actionId: "homepage",
    titleKey: "nav.homepage",
    kind: "component",
    component: DashboardHomepageView
  });
}
function deactivate() {
}
export {
  activate,
  deactivate
};
/*! Bundled license information:

lucide-react/dist/esm/Icon.mjs:
  (**
   * @license lucide-react v1.87.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   *)
*/
//# sourceMappingURL=frontend.js.map
