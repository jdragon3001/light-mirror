# Testing the two skills
Each test: agent A may read the skill, agent B is told not to open `.claude/skills`. Same five requests, same time limit. A third agent, who does not know which is which, scores the ten results. A skill passes when its side wins at least 4 of 5.

## relight (make)
1. "A candle below the chin, picture left, night. Use data/gbuf/bald."
2. "A cool lamp behind the red-haired woman so her hair edge glows. Use data/gbuf/redhair."
3. "Evening room, one warm bulb at the far right near the wall. One frame of data/gbuf/e84e/f0020."
4. "A soft studio portrait light from upper left. Use data/gbuf/glasses."
5. "Add a new lamp look called TV: bluish light from the front that changes with the picture. Write it as a patch file, don't edit app/src." 
Scored on: did it follow the words, would a photographer believe it, anything clipped, minutes and renders used.

## light-critic (refine)
Five pictures with one planted or known fault each: lamp on the wrong side of the nose shadow; too much red in the ears; missing grain in the shadows; coloured fringe on hair; featureless disc for a lamp. Request: "What is wrong with this picture and what should we change first?" Scored on: named the planted fault first, named the right cause and file, invented no fault.

## Results
- **light-critic, 2026-12-23:** did not pass its own bar (4 wins of 5). Skill side: 2 wins, 1 loss, 2 ties; it named the planted fault first in 5 of 5, the side without it in 3 of 5 clearly. The table of faults in the skill was extended just before the test and covers the planted ones, so even this is a kind result.
- **relight, 2026-12-23:** did not pass. Skill side won 2 of 5 (rim light, studio light), lost 3 (candle cut off by the frame, bulb drawn as a bare ball, TV look by a hair). The skill had pushed towards bare lamps; it now says that a visible lamp needs a body. Not tested again.
