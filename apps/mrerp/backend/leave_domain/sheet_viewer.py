"""Bounded source formatting for private attendance workbooks, never executable HTML."""
from io import BytesIO
from datetime import date, datetime
from zipfile import ZipFile
from xml.etree.ElementTree import iterparse, fromstring
import colorsys
from openpyxl import load_workbook
from openpyxl.styles.colors import COLOR_INDEX
from openpyxl.styles import Font, PatternFill, Alignment, Border
from openpyxl.utils.cell import range_boundaries, column_index_from_string

MAX_ROWS = 20000
MAX_COLUMNS = 40


def display_value(cell):
    value = cell.value
    if value is None: return ''
    if isinstance(value, (date, datetime)):
        number_format = getattr(cell, 'number_format', '').lower()
        if 'dd/mm' in number_format or 'd/m' in number_format:
            return value.strftime('%d/%m/%Y')
        if 'mm/dd' in number_format:
            return value.strftime('%m/%d/%Y')
        if 'yy' in number_format:
            return value.strftime('%Y-%m-%d')
        return value.isoformat()
    return str(value)[:2000]


def color(value, theme):
    if not value: return None
    rgb = None
    if value.type == 'rgb' and isinstance(value.rgb, str):
        rgb = value.rgb[-6:]
    if value.type == 'indexed' and 0 <= value.indexed < len(COLOR_INDEX):
        rgb = COLOR_INDEX[value.indexed][-6:]
    if value.type == 'theme':
        rgb = theme[value.theme] if 0 <= value.theme < len(theme) else None
    if not rgb: return None
    tint = value.tint or 0
    if tint:
        red, green, blue = [int(rgb[i:i+2], 16)/255 for i in (0, 2, 4)]
        hue, light, saturation = colorsys.rgb_to_hls(red, green, blue)
        light = light*(1+tint) if tint < 0 else light*(1-tint)+tint
        rgb = ''.join(f'{round(component*255):02X}' for component in colorsys.hls_to_rgb(hue, light, saturation))
    return '#' + rgb


def cell_style(cell, theme):
    font, fill = cell.font or Font(), cell.fill or PatternFill()
    alignment, border = cell.alignment or Alignment(), cell.border or Border()
    result = {'fontWeight': '700' if font.bold else '400', 'fontStyle': 'italic' if font.italic else 'normal',
              'fontFamily': font.name or 'Arial',
              'fontSize': min(40, max(8, float(font.sz or 11))) * 4 / 3,
              'textAlign': alignment.horizontal if alignment.horizontal in ('left', 'center', 'right', 'justify') else ('center' if isinstance(cell.value, bool) else 'right' if isinstance(cell.value, (int, float, date, datetime)) else 'left'),
              'verticalAlign': alignment.vertical if alignment.vertical in ('top', 'center', 'bottom') else 'middle',
              'whiteSpace': 'pre-wrap' if alignment.wrap_text else 'pre',
              'color': color(font.color, theme) or '#111111'}
    if result['verticalAlign'] == 'center': result['verticalAlign'] = 'middle'
    if fill.patternType == 'solid': result['backgroundColor'] = color(fill.fgColor, theme) or '#ffffff'
    if font.underline: result['textDecoration'] = 'underline'
    for side in ('top', 'right', 'bottom', 'left'):
        edge = getattr(border, side)
        if edge and edge.style:
            kind = 'dashed' if 'dash' in edge.style.lower() else 'dotted' if edge.style == 'dotted' else 'double' if edge.style == 'double' else 'solid'
            width = 2 if edge.style in ('medium', 'thick', 'double') else 1
            result['border'+side.title()] = f'{width}px {kind} {color(edge.color, theme) or "#333333"}'
    return result


def formatted_preview(content):
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=False, keep_links=False)
    try:
        theme = ['FFFFFF','000000','EEECE1','1F497D','4F81BD','C0504D','9BBB59','8064A2','4BACC6','F79646','0000FF','800080']
        if workbook.loaded_theme:
            palette = fromstring(workbook.loaded_theme).find('.//{http://schemas.openxmlformats.org/drawingml/2006/main}clrScheme')
            if palette is not None:
                names = ['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink']
                for index, name in enumerate(names):
                    entry = palette.find('{http://schemas.openxmlformats.org/drawingml/2006/main}'+name)
                    if entry is not None and len(entry):
                        theme[index] = entry[0].attrib.get('lastClr', entry[0].attrib.get('val', theme[index]))
        output = []
        with ZipFile(BytesIO(content)) as archive:
            for sheet in workbook.worksheets:
                if sheet.sheet_state != 'visible': continue
                if len(output) >= 5: break
                heights, widths, merges = {}, {}, []
                max_row, max_column = 1, 1
                with archive.open(sheet._worksheet_path) as source:
                    for _, element in iterparse(source, events=('end',)):
                        name = element.tag.rsplit('}', 1)[-1]
                        if name == 'row':
                            row = int(element.attrib.get('r', 1)); max_row = max(max_row, row)
                            if row <= MAX_ROWS and 'ht' in element.attrib: heights[str(row-1)] = min(600, max(16, float(element.attrib['ht'])*4/3))
                        elif name == 'c':
                            address = element.attrib.get('r', 'A1')
                            letters = ''.join(c for c in address if c.isalpha())
                            max_column = max(max_column, column_index_from_string(letters or 'A'))
                        elif name == 'col':
                            for index in range(int(element.attrib['min']), min(MAX_COLUMNS, int(element.attrib['max']))+1):
                                widths[str(index-1)] = min(800, max(20, float(element.attrib.get('width', 12))*7+5))
                        elif name == 'mergeCell' and len(merges) < 10000:
                            left, top, right, bottom = range_boundaries(element.attrib['ref'])
                            if left <= MAX_COLUMNS and top <= MAX_ROWS:
                                merges.append([top-1, left-1, min(bottom, MAX_ROWS)-1, min(right, MAX_COLUMNS)-1])
                                max_row = max(max_row, bottom); max_column = max(max_column, right)
                        element.clear()
                row_count, column_count = min(MAX_ROWS, max_row), min(MAX_COLUMNS, max_column)
                sheet.reset_dimensions()
                rows, style_ids, styles, lookup = [], [], [], {}
                for source_row in sheet.iter_rows(max_row=row_count, max_col=column_count):
                    values, ids = [], []
                    for cell in source_row:
                        values.append(display_value(cell))
                        key = (getattr(cell, '_style_id', 0), 'bool' if isinstance(cell.value, bool) else 'number' if isinstance(cell.value, (int, float, date, datetime)) else 'text')
                        if key not in lookup:
                            lookup[key] = len(styles); styles.append(cell_style(cell, theme))
                        ids.append(lookup[key])
                    rows.append(values); style_ids.append(ids)
                output.append({'name': sheet.title, 'rows': rows, 'style_ids': style_ids, 'styles': styles,
                               'merges': merges, 'column_widths': [widths.get(str(c), 89) for c in range(column_count)],
                               'row_heights': heights, 'truncated': max_row > MAX_ROWS or max_column > MAX_COLUMNS})
        return {'schema_version': 3, 'sheets': output, 'limited': len(workbook.worksheets)>5,
                'notice': 'Màu, ô gộp và bố cục lấy từ file gốc. Công thức giữ dạng chữ, không tính lại.'}
    finally:
        workbook.close()
