---
description: 'Human only: unlock the design system so it can change'
disable-model-invocation: true
allowed-tools: Bash(acproof design reopen:*), Bash(echo:*)
---
The human ran `acproof design reopen` with this command. Its output, then its exit code:

!`acproof design reopen $ARGUMENTS 2>&1; echo "exit $?"`

If the last line is not `exit 0`, acproof refused or failed: tell the human why, in its words, and what it says to do.
Tell the human the result in a sentence or two, then end your turn. Run nothing else.
