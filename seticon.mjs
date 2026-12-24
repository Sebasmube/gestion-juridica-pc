import * as ResEdit from 'resedit';
import fs from 'fs';
const exe = process.argv[2];
const data = fs.readFileSync(exe);
const e = ResEdit.NtExecutable.from(data, { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(e);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync('icon.ico'));
const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const gid = groups.length ? groups[0].id : 1, lang = groups.length ? groups[0].lang : 1033;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, gid, lang, ico.icons.map(i => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
if (vi) {
  vi.setStringValues({ lang: 1033, codepage: 1200 }, { FileDescription: 'Gestión jurídica PC', ProductName: 'Gestión jurídica PC', OriginalFilename: 'GestionJuridicaPC.exe', CompanyName: 'Gestión jurídica' });
  vi.outputToResourceEntries(res.entries);
}
res.outputResource(e);
fs.writeFileSync(exe, Buffer.from(e.generate()));
console.log('icono aplicado');
