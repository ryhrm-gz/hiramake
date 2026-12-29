# Usage

The user's plan with an agent has limits: so much in 5 hours, and so much in a week. Both are shared by all that the user does with that agent, in this thread and elsewhere.

    hrmk usage                          # what is left of the plan with this thread's agent
    hrmk usage --provider antigravity   # with another one

To look is always fine. The numbers are up to a few minutes old.

## Stopping before the plan is used up

When the user says something like "stop when 10% of my usage is left", set that before you begin with the work:

    hrmk usage stop-at 10               # at 10% left of the 5 hours
    hrmk usage stop-at --weekly 20      # at 20% left of the week
    hrmk usage stop-at 10 --weekly 20   # at whichever comes first

- If the user does not say which limit, it is that of the 5 hours. If they name one, as in "the weekly limit", take that one and only that one.
- The number is what is left. "Stop at 90% used" is `stop-at 10`.
- Add `--resume` only if the user asks to have the work go on once the limit starts over.
- Each call replaces what was set before. `hrmk usage clear` takes it back.
- Tell the user in a few words what you set and how much is left now. The app shows it above the message box, where they can take it back too.

Set it only when the user asks for it. If it is refused, tell the user why, and don't stand in for it by watching the usage yourself.

Then work as always. Don't check the usage as you go, and don't stop early or hurry on its account: hiramake watches it. Once the point is reached you get a message in `<usage_stop>`, and a few minutes to leave the work in order and say how far it is.
