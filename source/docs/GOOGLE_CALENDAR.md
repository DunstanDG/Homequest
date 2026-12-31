# Google Calendar

**Out, one at a time (in the app).** Open an event and choose *Add to Google Calendar*. It is a link (`src/family/googleLink.ts`) that opens Google with the event filled in; saving it is up to the person. HomeQuest holds no Google sign-in. The notes carry `HomeQuest ref: <calId>`. Later changes in HomeQuest do not follow the event to Google.

**In, automatically (home server).** A small service reads each calendar's *Secret address in iCal format* every few minutes and writes ordinary `cal` events with ids starting `gcal-`. The address is a password: it lives only on the home server, never in this repo or the family log.

- Repeating events are copied 90 days ahead, one-off events a year ahead.
- Skipped: cancelled, declined, anything with a `HomeQuest ref:`, and anything already typed into HomeQuest (same title, start and person). Private events show as "Busy". Google's notes are not copied.
- The same event on two calendars becomes one event with both people.
- An event is rewritten only when it changes in Google. People and category edited in HomeQuest are kept, and an event removed in HomeQuest stays removed.
- Nothing is removed if a calendar can't be read, or if more than half the events vanish at once.
