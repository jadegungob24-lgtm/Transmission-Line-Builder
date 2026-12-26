import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { distanceM, offsetLL } from './geo';
import { buildRowCorridorsGeo, widthRange } from './row';
import { fmtRoadLen, pathLengthM, roadConnections, roadId, ROAD_CLASSES, ROAD_STYLE } from './roads';
import { roadPath, structureTag } from './store';
import type { Road, RoadClass, Span, Structure } from './types';

// Google Earth export: every structure as a pin named with its designation (T-001,
// DS-002, SS-003 …) and nothing else, so clicking a pin shows just its name; every
// span as a line; centerlines, ROW corridors and access roads, packed into a .kmz.
// The full details (coordinates, heights …) stay in the Structure List and Excel.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "#ff5a5f" → KML "aabbggrr". */
function kmlColor(hex: string, alpha = 'ff') {
  const h = hex.replace('#', '');
  return `${alpha}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
}

const ICON = 'http://maps.google.com/mapfiles/kml/shapes/placemark_square.png';
const DIVING_ICON = 'http://maps.google.com/mapfiles/kml/shapes/open-diamond.png';
/** Balloon that shows only the pin's name (no notes, tables or directions links). */
const NAME_ONLY = '<BalloonStyle><text><![CDATA[<b>$[name]</b>]]></text></BalloonStyle>';

const STATION_ICON = 'http://maps.google.com/mapfiles/kml/shapes/square.png';
const TOWER_PIN_COLOR = '#FF0000';
const ROW_COLOR = '#00FFFF';

export function buildKml(project: string, structures: Record<string, Structure>, spans: Record<string, Span>, roads: Record<string, Road> = {}): string {
  const list = Object.values(structures).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const styles: string[] = [];
  for (const v of Object.values(VOLTAGES)) {
    styles.push(
      `<Style id="t-${v.id}"><IconStyle><color>${kmlColor(TOWER_PIN_COLOR)}</color><scale>0.6</scale><Icon><href>${ICON}</href></Icon></IconStyle>` +
        `<LabelStyle><scale>0.6</scale></LabelStyle>${NAME_ONLY}</Style>`,
      `<Style id="l-${v.id}"><LineStyle><color>${kmlColor(v.centerlineColor)}</color><width>0.8</width></LineStyle></Style>`,
      `<Style id="cl-${v.id}"><LineStyle><color>${kmlColor(v.centerlineColor)}</color><width>0.8</width></LineStyle></Style>`,
      `<Style id="row-${v.id}"><LineStyle><color>${kmlColor(ROW_COLOR, 'ff')}</color><width>0.8</width></LineStyle>` +
        `<PolyStyle><color>${kmlColor(ROW_COLOR, '26')}</color><outline>1</outline></PolyStyle></Style>`,
    );
  }
  styles.push(
    `<Style id="ss"><IconStyle><color>ffffffff</color><scale>0.6</scale><Icon><href>${STATION_ICON}</href></Icon></IconStyle><LabelStyle><scale>0.6</scale></LabelStyle>${NAME_ONLY}</Style>`,
    `<Style id="pp"><IconStyle><color>ff3dd2ff</color><scale>0.6</scale><Icon><href>${STATION_ICON}</href></Icon></IconStyle><LabelStyle><scale>0.6</scale></LabelStyle>${NAME_ONLY}</Style>`,
    `<Style id="ds"><IconStyle><color>${kmlColor('#e8b730')}</color><scale>0.8</scale><Icon><href>${DIVING_ICON}</href></Icon></IconStyle><LabelStyle><scale>0.6</scale></LabelStyle>${NAME_ONLY}</Style>`,
    ...(Object.entries(ROAD_STYLE) as [RoadClass, (typeof ROAD_STYLE)[RoadClass]][]).map(([k, r]) =>
      `<Style id="road-${k}"><LineStyle><color>${kmlColor(r.color)}</color><width>${r.kmlWidth}</width></LineStyle></Style>`),
    `<Style id="ss-area"><LineStyle><color>ffffffff</color><width>1.2</width></LineStyle><PolyStyle><color>33ffffff</color><outline>1</outline></PolyStyle></Style>`,
  );

  const pins = list.map((st) => {
    const def = DEF_BY_ID[st.defId];
    const style = def.role === 'substation' ? 'ss' : def.role === 'source' ? 'pp' : def.id === 'diving' ? 'ds' : `t-${st.voltage}`;
    return (
      `<Placemark><name>${esc(structureTag(st))}</name><styleUrl>#${style}</styleUrl>` +
      `<Point><altitudeMode>clampToGround</altitudeMode><coordinates>${st.lng.toFixed(8)},${st.lat.toFixed(8)},0</coordinates></Point></Placemark>`
    );
  });

  const lines = Object.values(spans)
    .map((sp) => ({ sp, A: structures[sp.a], B: structures[sp.b] }))
    .filter((r) => r.A && r.B)
    .map(({ sp, A, B }) => {
      const [P, Q] = (A.no ?? 0) <= (B.no ?? 0) ? [A, B] : [B, A];
      return (
        `<Placemark><name>${esc(`${structureTag(P)} – ${structureTag(Q)}`)}</name><styleUrl>#l-${sp.voltage}</styleUrl>` +
        `<description>${esc(`${VOLTAGES[sp.voltage].label} · ${distanceM(P, Q).toFixed(0)} m`)}</description>` +
        `<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>` +
        `<coordinates>${P.lng.toFixed(8)},${P.lat.toFixed(8)},0 ${Q.lng.toFixed(8)},${Q.lat.toFixed(8)},0</coordinates></LineString></Placemark>`
      );
    });

  const rawCorridors = buildRowCorridorsGeo(structures, spans);
  const centerlines = rawCorridors.map((c) => {
    const clCoords = c.centerline.map((p) => `${p.lng.toFixed(8)},${p.lat.toFixed(8)},0`).join(' ');
    return (
      `<Placemark><name>${esc(`${VOLTAGES[c.voltage].label} Centerline · ${c.label.replace(/ \([^()]*\)$/, '')}`)}</name>` +
      `<styleUrl>#cl-${c.voltage}</styleUrl>` +
      `<description>${esc(`${VOLTAGES[c.voltage].label} Alignment Centerline · ${(c.lengthM / 1000).toFixed(3)} km · NGCP color ${c.color}`)}</description>` +
      `<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>` +
      `<coordinates>${clCoords}</coordinates></LineString></Placemark>`
    );
  });

  const corridors = rawCorridors.map((c) => {
    const rows: [string, string][] = [
      ['Voltage', VOLTAGES[c.voltage].label],
      ...(c.own
        ? [['Left of centerline', `${widthRange(c.own.left)} m`], ['Right of centerline', `${widthRange(c.own.right)} m`], ['Left and right', `Seen from ${c.own.from} to ${c.own.to}`]] as [string, string][]
        : [['ROW from centerline', `±${c.halfWidthM.toFixed(1)} m`], ['Total ROW width', `${(c.halfWidthM * 2).toFixed(1)} m`]] as [string, string][]),
      ['Alignment length', `${(c.lengthM / 1000).toFixed(3)} km`],
      ['Corridor area', `${(c.areaM2 / 10000).toFixed(2)} ha (${Math.round(c.areaM2).toLocaleString('en-US')} m²)`],
      ['Standard', c.own ? 'Widths entered for this project' : VOLTAGES[c.voltage].kv >= 69 ? 'NGCP Circular No. 2010-17' : 'TransCo draft ROW guideline (2012), p. 9'],
    ];
    const table = `<table>${rows.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('')}</table>`;
    const ringCoords = c.polygon.map((p) => `${p.lng.toFixed(8)},${p.lat.toFixed(8)},0`).join(' ');
    return (
      `<Placemark><name>${esc(c.label)}</name><styleUrl>#row-${c.voltage}</styleUrl>` +
      `<description><![CDATA[${table}]]></description>` +
      `<ExtendedData>${rows.map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('')}</ExtendedData>` +
      `<Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>` +
      `<outerBoundaryIs><LinearRing><coordinates>${ringCoords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
    );
  });

  const stationAreas = list
    .filter((st) => DEF_BY_ID[st.defId]?.footprint)
    .map((st) => {
      const def = DEF_BY_ID[st.defId];
      const [fw, fd] = def.footprint!;
      const hx = fw / 2;
      const hy = fd / 2;
      const rad = (st.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const corners = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]].map(([lx, ly]) => {
        const p = offsetLL(st, lx * cos + ly * sin, -lx * sin + ly * cos);
        return `${p.lng.toFixed(8)},${p.lat.toFixed(8)},0`;
      }).join(' ');
      return (
        `<Placemark><name>${esc(`${structureTag(st)} · ${def.name} (${def.areaHa?.toFixed(1)} ha)`)}</name>` +
        `<styleUrl>#ss-area</styleUrl>` +
        `<description>${esc(`${def.name} · ${def.areaHa?.toFixed(1)} ha (${fw} × ${fd} m)`)}</description>` +
        `<Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>` +
        `<outerBoundaryIs><LinearRing><coordinates>${corners}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`
      );
    });

  // Access roads: one folder per classification, each road with its class style and
  // its properties as ExtendedData (read back by the road import).
  const roadFolders = ROAD_CLASSES.map((cls) => {
    const marks = Object.values(roads)
      .filter((r) => r.cls === cls)
      .sort((a, b) => a.no - b.no)
      .map((r) => {
        const path = roadPath(r, structures);
        const conn = roadConnections(r, structures);
        const data: [string, string][] = [
          ['Road ID', roadId(r)],
          ['Road name', r.name ?? ''],
          ['Classification', ROAD_STYLE[r.cls].label],
          ['Width (m)', String(r.widthM)],
          ['Length', fmtRoadLen(pathLengthM(path))],
          ['Start', conn.start ? structureTag(conn.start) : ''],
          ['End', conn.end ? structureTag(conn.end) : ''],
          ...(r.remarks ? [['Remarks', r.remarks] as [string, string]] : []),
        ];
        const coords = path.map((q) => `${q.lng.toFixed(8)},${q.lat.toFixed(8)},0`).join(' ');
        return (
          `<Placemark><name>${esc(r.name ? `${roadId(r)} ${r.name}` : roadId(r))}</name><styleUrl>#road-${r.cls}</styleUrl>` +
          `<description>${esc(`${ROAD_STYLE[r.cls].label} · ${r.widthM} m wide · ${fmtRoadLen(pathLengthM(path))}`)}</description>` +
          `<ExtendedData>${data.map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('')}</ExtendedData>` +
          `<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${coords}</coordinates></LineString></Placemark>`
        );
      });
    return marks.length ? `<Folder><name>${ROAD_STYLE[cls].plural}</name><open>1</open>${marks.join('')}</Folder>` : '';
  }).filter(Boolean);

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(project)}</name>` +
    `<description>${esc(`Exported from Transmission Line Builder · ${list.length} structures · centerlines, NGCP ROW corridors & access roads`)}</description>` +
    styles.join('') +
    `<Folder><name>Structures</name><open>1</open>${pins.join('')}</Folder>` +
    (stationAreas.length ? `<Folder><name>Substation Areas</name><open>1</open>${stationAreas.join('')}</Folder>` : '') +
    (centerlines.length ? `<Folder><name>Centerline</name><open>1</open>${centerlines.join('')}</Folder>` : '') +
    (lines.length ? `<Folder><name>Lines</name>${lines.join('')}</Folder>` : '') +
    (corridors.length ? `<Folder><name>ROW Corridor</name><open>1</open>${corridors.join('')}</Folder>` : '') +
    (roadFolders.length ? `<Folder><name>Access Roads</name><open>1</open>${roadFolders.join('')}</Folder>` : '') +
    `</Document></kml>`
  );
}

// ---------------------------------------------------------------- minimal zip (stored, no compression)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip archive with the given files stored uncompressed (all a .kmz needs). */
export function zipStore(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/vnd.google-earth.kmz' });
}

export function buildKmz(project: string, structures: Record<string, Structure>, spans: Record<string, Span>, roads: Record<string, Road> = {}): Blob {
  const kml = new TextEncoder().encode(buildKml(project, structures, spans, roads));
  return zipStore([{ name: 'doc.kml', data: kml }]);
}
