# homeplanner

HomeQuest's planner. Runs on the planner container (CT 107) on mega. It reads the family event log in Supabase, turns a
goal ("friends round for dinner on Saturday") into ordered steps, and once a parent starts the plan, hands each step to
the right person as an ordinary HomeQuest task when everything before it is done. See HomeQuest's `docs/PLANNER.md`
for the events and the app side.

```
goal text ──LLM──► goal facts ──Unified Planning + Fast Downward──► steps ──► planner-plan event
                        ▲                         │ missing fact?
                        └──LLM proposes an action ┘ (validated, learned, kept as planner-action)
accepted plan ──► task events one by one as steps come due ──► home server's day planner fits them in
```

## Install (on CT 107, as root)

```sh
tar xzf homeplanner.tar.gz && cd homeplanner && sh deploy/install.sh
nano /etc/homeplanner/env        # FAMILY_KEY, OLLAMA_URL/OLLAMA_MODEL, optional GEMINI_API_KEY, WEATHER_LAT/LON
systemctl restart homeplanner
set -a; . /etc/homeplanner/env; set +a; cd /tmp && PYTHONPATH=/opt/homeplanner runuser -u homeplanner -- /opt/planner/bin/python -m homeplanner.main --check
journalctl -u homeplanner -f
```

`--check` tests Supabase, each language model, Fast Downward and the weather. `curl localhost:8795/health` shows the
last tick. Logs carry counts and outcomes only, never goal text, titles or names.

## Files

| File | Job |
| --- | --- |
| `library.py` | Starter household actions, buy/put-away actions for stock, the validator, the missing-fact check. |
| `solver.py` | Compiles the library to Unified Planning, solves (cheapest plan in minutes), turns it into steps with dependencies. |
| `llm.py` | Goal → facts, missing fact → new action. Ollama first, Gemini fallback, names hidden from the cloud. |
| `world.py` | What's true now: people, drivers, car, weather (Open-Meteo), stock (the shopping list). |
| `state.py` | Folds the family log (latest wins, `void` undoes). |
| `engine.py` | The goal lifecycle: queued → thinking → ready → active → done, blocked/failed/cancelled; waits for the local model unless urgent. |
| `scheduler.py` | The brief each tick: rebuild today's and tomorrow's, steps into tasks, alerts (tomorrow's brief, coming up, step reminders), learning prep lists when there's capacity. |
| `brief.py`, `kits.py` | What a calendar item needs getting ready (starter and learned prep lists), and the family's answers (once / always). |
| `notify.py` | Queues push alerts in the family's `scheduled_notifications` table, with the app's own tags. |
| `recur.py` | Calendar repeats, ported from the app. |
| `supa.py` | PostgREST pull/push with the anon key and `x-family-key`, like the app. No service-role key. |
| `main.py` | The loop, `--once`, `--check`, health endpoint. |

## Tests

```sh
pip install unified-planning up-fast-downward pytest
python -m pytest -q
```
