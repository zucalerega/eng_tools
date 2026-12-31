// The slides' template where the team hasn't set one: a title slide and a content slide, on white, in the fonts Office
// comes with.

import { encode, type Parts } from "./template";

const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const ALL = `${A} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const COLORS = {
    dk1: "1B2230",
    lt1: "FFFFFF",
    dk2: "24324A",
    lt2: "EEF1F6",
    accent1: "1F4E8C",
    accent2: "C98A00",
    accent3: "2E7D5B",
    accent4: "8C3B2E",
    accent5: "5B6B85",
    accent6: "7A5EA8",
    hlink: "1F4E8C",
    folHlink: "5B6B85",
};

const emu = (inches: number) => Math.round(inches * 914400);
const shape = (id: number, name: string, ph: string, box: number[] | null, style = "", text = name) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${
        box
            ? `<a:xfrm><a:off x="${emu(box[0]!)}" y="${emu(box[1]!)}"/><a:ext cx="${emu(box[2]!)}" cy="${emu(box[3]!)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`
            : ""
    }</p:spPr><p:txBody>${style || "<a:bodyPr/><a:lstStyle/>"}<a:p>${ph.includes("sldNum") ? '<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld>' : `<a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r>`}</a:p></p:txBody></p:sp>`;
const tree = (shapes: string, background = "") =>
    `${background}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
const fill = (color: string) => `<a:solidFill><a:schemeClr val="${color}"/></a:solidFill>`;
const layout = (name: string, shapes: string) =>
    `${HEAD}<p:sldLayout ${ALL} preserve="1"><p:cSld name="${name}">${tree(shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const line = (bold: boolean, size: number) =>
    `<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="${size}" b="${bold ? 1 : 0}">${fill("accent1")}</a:defRPr></a:lvl1pPr></a:lstStyle>`;
const rels = (all: [string, string][]) =>
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.map(([kind, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${kind}" Target="${target}"/>`).join("")}</Relationships>`;

const level = (n: number, size: number) =>
    `<a:lvl${n}pPr marL="${228600 + 457200 * (n - 1)}" indent="-228600" algn="l"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="${size}">${fill("tx1")}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${n}pPr>`;
const thin = `<a:ln w="9525">${fill("phClr")}</a:ln>`;

/** The plain template's files. */
export function plainTemplate(): Parts {
    const theme = `${HEAD}<a:theme ${A} name="Plain"><a:themeElements><a:clrScheme name="Plain">${Object.entries(COLORS)
        .map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`)
        .join(
            "",
        )}</a:clrScheme><a:fontScheme name="Plain">${["major", "minor"].map((one) => `<a:${one}Font><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${one}Font>`).join("")}</a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${fill("phClr").repeat(3)}</a:fillStyleLst><a:lnStyleLst>${thin.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill("phClr").repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
    const master = `${HEAD}<p:sldMaster ${ALL}><p:cSld>${tree(
        shape(2, "Title", 'type="title"', [0.9, 0.4, 11.5, 0.95], '<a:bodyPr anchor="b"/><a:lstStyle/>') +
            shape(3, "Body", 'type="body" idx="1"', [0.9, 2, 11.5, 4.8]) +
            shape(
                4,
                "Slide Number",
                'type="sldNum" sz="quarter" idx="4"',
                [11.4, 6.95, 1, 0.3],
                '<a:bodyPr/><a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1100"/></a:lvl1pPr></a:lstStyle>',
            ),
        "<p:bg><p:bgPr>" + fill("bg1") + "<a:effectLst/></p:bgPr></p:bg>",
    )}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="4000" b="1">${fill("tx1")}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1, 2400)}${level(2, 2000)}${level(3, 1800)}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`;
    const slides = "application/vnd.openxmlformats-officedocument.presentationml";
    const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[
        ["presentation.xml", `${slides}.presentation.main+xml`],
        ["slideMasters/slideMaster1.xml", `${slides}.slideMaster+xml`],
        ["slideLayouts/slideLayout1.xml", `${slides}.slideLayout+xml`],
        ["slideLayouts/slideLayout2.xml", `${slides}.slideLayout+xml`],
        ["theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"],
    ]
        .map(([path, type]) => `<Override PartName="/ppt/${path}" ContentType="${type}"/>`)
        .join("")}</Types>`;
    const files: Record<string, string> = {
        "[Content_Types].xml": types,
        "_rels/.rels": rels([["officeDocument", "ppt/presentation.xml"]]),
        "ppt/presentation.xml": `${HEAD}<p:presentation ${ALL}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
        "ppt/_rels/presentation.xml.rels": rels([
            ["slideMaster", "slideMasters/slideMaster1.xml"],
            ["theme", "theme/theme1.xml"],
        ]),
        "ppt/theme/theme1.xml": theme,
        "ppt/slideMasters/slideMaster1.xml": master,
        "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([
            ["slideLayout", "../slideLayouts/slideLayout1.xml"],
            ["slideLayout", "../slideLayouts/slideLayout2.xml"],
            ["theme", "../theme/theme1.xml"],
        ]),
        "ppt/slideLayouts/slideLayout1.xml": layout(
            "Title",
            shape(2, "Title", 'type="ctrTitle"', [1.2, 2, 11, 1.6], '<a:bodyPr anchor="b"/><a:lstStyle/>') +
                shape(
                    3,
                    "Subtitle",
                    'type="subTitle" idx="1"',
                    [1.2, 3.75, 11, 1.8],
                    line(false, 2000).replace('b">', 't">'),
                ),
        ),
        "ppt/slideLayouts/slideLayout2.xml": layout(
            "Content",
            shape(2, "Title", 'type="title"', null) +
                shape(3, "Content", 'idx="1"', null) +
                shape(4, "Question", 'type="body" sz="quarter" idx="13"', [0.9, 1.35, 11.5, 0.45], line(true, 1800)) +
                shape(5, "Slide Number", 'type="sldNum" sz="quarter" idx="12"', null),
        ),
    };
    for (const n of [1, 2])
        files[`ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`] = rels([
            ["slideMaster", "../slideMasters/slideMaster1.xml"],
        ]);
    return new Map(Object.entries(files).map(([path, text]) => [path, encode(text)]));
}
