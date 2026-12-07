"""Compile reviewed food modules into a CLI-created migration. Never opens a DB."""
from pathlib import Path
import argparse
import hashlib
import re

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path, help="Existing file created by supabase migration new")
args = parser.parse_args()
output = args.output.resolve()
if output.parent != root / "supabase/migrations" or not output.is_file():
    parser.error("output must be an existing CLI-created migration in this repository")
if output.stat().st_size and not output.read_text().startswith("-- Generated costing foundation"):
    parser.error("refusing to overwrite an unrelated migration")
modules = sorted((root / "supabase/design/costing_inventory").glob("[0-9][0-9][0-9]_*.sql"))
if len(modules) != 9:
    raise SystemExit("expected exactly nine reviewed modules")
parts = ["-- Generated costing foundation; source modules remain the editable reference.",
         "-- Native DDL and rollback-only contract tests must pass before applying."]
for source in modules:
    parts.append("-- " + source.name + " sha256=" + hashlib.sha256(source.read_bytes()).hexdigest())
parts += ["begin;", "set local lock_timeout='2s';", "set local statement_timeout='30s';", """
do $$ begin
  if to_regnamespace('timefit_food_private') is not null or exists (
    select 1 from pg_tables where schemaname='public' and left(tablename,18)='timefit_user_food_'
  ) then raise exception 'FOOD_FOUNDATION_ALREADY_EXISTS_RECONCILE_MIGRATIONS'; end if;
end $$;
"""]
for source in modules:
    sql = source.read_text()
    match = re.search(r"^begin;\s*$", sql, re.I | re.M)
    if not match or not re.search(r"^commit;\s*$", sql, re.I | re.M):
        raise SystemExit("missing reviewed transaction boundary: " + source.name)
    sql = sql[match.end():]
    sql = re.sub(r"^commit;\s*$", "", sql, flags=re.I | re.M)
    parts += ["\n-- SOURCE: " + source.name, sql.strip()]
parts += ["\nnotify pgrst, 'reload schema';", "commit;", ""]
output.write_text("\n".join(parts))
print(str(output.relative_to(root)))
print("sha256=" + hashlib.sha256(output.read_bytes()).hexdigest())
