// Parse Shell-only modules before a live restart takes the working copy down.
import GLib from 'gi://GLib';

for (const path of ARGV) {
    const [, bytes] = GLib.file_get_contents(path);
    const source = new TextDecoder().decode(bytes);
    const ast = Reflect.parse(source, {source: path, target: 'module'});
    for (const statement of ast.body) {
        if (statement.type !== 'ImportDeclaration')
            continue;
        const spec = statement.moduleRequest.source.value;
        if (!spec.startsWith('.'))
            continue;
        const sibling = GLib.build_filenamev([GLib.path_get_dirname(path), spec.slice(2)]);
        if (!spec.startsWith('./') || !ARGV.includes(sibling))
            throw new Error(`${path} imports an unpackaged file: ${spec}`);
    }
}
print('Module checks passed');
