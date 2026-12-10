#!/usr/bin/env python3
"""Create an isolated allocation-hook diagnostic config; never edit production sdkconfig."""
from pathlib import Path
root=Path(__file__).resolve().parents[1]
source=(root/'sdkconfig').read_text()
assert 'CONFIG_HEAP_TRACING_OFF=y' in source,'Keep the normal build free of standalone tracing'
source=source.replace('# CONFIG_HEAP_USE_HOOKS is not set','CONFIG_HEAP_USE_HOOKS=y')
assert 'CONFIG_HEAP_USE_HOOKS=y' in source
out=root/'build-memory-trace'/'sdkconfig';out.parent.mkdir(exist_ok=True);out.write_text(source)
print(out)
