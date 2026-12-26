import re, io, sys

FILES = {
 'src/app/api/opening-balances/route.ts': ['GET','POST'],
 'src/app/api/opening-balances/adjust/route.ts': ['POST'],
 'src/app/api/opening-balances/reverse/route.ts': ['POST'],
 'src/app/api/purchases/preview/route.ts': ['POST'],
 'src/app/api/sales/preview/route.ts': ['POST'],
 'src/app/api/settings/system/route.ts': ['GET','PATCH'],
 'src/app/api/settings/vat/route.ts': ['GET'],
 'src/app/api/audit-log/route.ts': ['GET'],
}

for path, methods in FILES.items():
    s = open(path, encoding='utf-8').read()

    # import withApiErrors from the same module the file already uses, or add it
    m = re.search(r'import \{([^}]*)\} from "@/lib/api-errors";', s)
    if m:
        names = [n.strip() for n in m.group(1).split(',') if n.strip()]
        if 'withApiErrors' not in names:
            names = sorted(set(names + ['withApiErrors']))
            s = s[:m.start()] + 'import { ' + ', '.join(names) + ' } from "@/lib/api-errors";' + s[m.end():]
    else:
        # put it after the last import line
        lines = s.split('\n')
        last = max(i for i, l in enumerate(lines) if l.startswith('import '))
        lines.insert(last + 1, 'import { withApiErrors } from "@/lib/api-errors";')
        s = '\n'.join(lines)

    exports = []
    for meth in methods:
        pat = re.compile(r'export async function ' + meth + r'\(([^)]*)\)')
        found = pat.findall(s)
        assert len(found) == 1, (path, meth, found)
        s = pat.sub('async function ' + meth + '__raw(' + found[0] + ')', s, count=1)
        exports.append(meth)

    block = '\n'.join('export const %s = withApiErrors(%s__raw);' % (m, m) for m in exports)
    s = s.rstrip('\n') + '\n\n' + block + '\n'
    open(path, 'w', encoding='utf-8').write(s)
    print(path, exports)
