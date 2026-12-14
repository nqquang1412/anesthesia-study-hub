// Chỉ cần khi làm mới tài nguyên từ repo
import fs from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as icons from "lucide-react";
const use="PanelsTopLeft BookOpen Library Layers Workflow Settings Search PanelLeft PanelRight X ArrowLeft ArrowRight ChevronLeft ChevronRight Check SlidersHorizontal Highlighter Flag Focus MoreHorizontal Bookmark List Plus Minus Undo2 Redo2 Move SquareDashed MousePointer2 Scan Eye EyeOff Clock3 Menu Sun Moon Keyboard NotebookPen RotateCcw ChartNoAxesCombined CircleHelp".split(" ");
const dict=Object.fromEntries(use.map(k=>[k,renderToStaticMarkup(createElement(icons[k],{size:18,strokeWidth:1.7,'aria-hidden':true}))]));
fs.writeFileSync(new URL('icons.js',import.meta.url),'const icon='+JSON.stringify(dict,null,1));
const src=fs.readFileSync("src/styles/tokens.css","utf8");
fs.writeFileSync(new URL('fonts.css',import.meta.url),src.slice(src.indexOf('@font-face'),src.indexOf(':where(:root)')).replaceAll('../assets/','../../../../../src/assets/'));
fs.copyFileSync('node_modules/lucide-react/LICENSE',new URL('LICENSE-lucide.txt',import.meta.url));
