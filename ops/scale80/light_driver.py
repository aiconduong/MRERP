"""Short comparison run, only after heavy-run audit and synthetic fixture resize."""
import json
from pathlib import Path
from driver import phase
assert Path('/qa/final-reconciliation.json').exists()
assert json.loads(Path('/qa/source.json').read_text())['campaign_count']==20
Path('/qa/light-start').write_text('ready')
r=phase(100,180,'20campaigns-100users')
Path('/qa/light-results.json').write_text(json.dumps(r,indent=2))
Path('/qa/light-done').write_text('done')
