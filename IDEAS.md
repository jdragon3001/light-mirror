# Ideas: 30 more things the light mirror could do

Ranked by surprise for the effort, best first. "He" is the person at the mirror. **TOP** marks the six to try first. Effort: S is a preset or a gesture, M is a new piece, L is a project. These are untested guesses, and all of them wait for the core light to be excellent.

1. **TOP, S. Lights out.** He sweeps his palm down and the real room falls dark, leaving only the orb on his face and wall.
   Turn the engine's room_dim near zero and keep the sphere light; all the grain and exposure work then shows. Why top: the biggest jump for the least code, and it makes every other idea look twice as real.
2. **TOP, S. Light in your fist.** He closes his hand on the orb; red light glows through his fingers and blades of light sweep the room as they open.
   Hand joints become occluders for the soft shadow, plus the skin transmission the face already needs. Why top: it answers to his own hand, and no flat filter can fake it.
3. **TOP, S. Blow out the candle.** The orb is a flame; he puckers and blows, it gutters, dies to an ember and smoke, and the room goes dark. A finger snap relights it.
   Lip shape from the face mesh (no microphone), flicker drives light position and power, snap is a hand pose. Why top: it feels like the mirror noticed him.
4. **TOP, S. Throw the sun.** He hurls a glowing ball; it lights the wall, desk and his face as it flies, and every shadow swings with each bounce.
   A physics ball that is also the sphere light; nothing new. Why top: it joins the light and the balls into one moment.
5. **TOP, S. Your shadow stays behind.** He squeezes the orb, it flashes, and he steps away leaving his shadow frozen in glowing paint on the wall.
   Save one frame's wall-plane visibility as a texture and fade it slowly. Why top: it looks impossible and costs one buffer.
6. **TOP, M. Touch a thing, it becomes a lamp.** He taps his real mug and it glows from inside, lighting his hand, desk and face.
   Fingertip plus depth picks the region, which becomes emissive, lit as a few small sphere lights. Why top: his own object changes, the surest surprise here (needs a clean cut-out).
7. S. **Two colours from one.** He pulls the orb apart into red and blue; his nose throws two coloured shadows that cross.
   Two sphere lights, pinch points set their places.
8. S. **Set it down.** He puts the orb on the desk and it stays there, a lamp he can lean over and around.
   Physics body with high damping resting on the desk plane.
9. S. **Campfire face.** A low orange flicker under his chin, deep nose shadows up the forehead, embers drifting past.
   Noise on the light's power and position; embers are tiny emissive particles.
10. S. **Storm outside.** Lightning slams hard shadows onto the wall from a window that is not there, then dark, then distant flashes.
    A large off-screen light, timed bursts, thunder after a delay.
11. S. **Eclipse.** A little moon orbits his head; as it passes the sun his face falls into its soft shadow.
    One sphere light, one sphere occluder, a circular path around the face mesh.
12. S. **Disco ball.** A mirrored ball spins above him and hundreds of dots crawl over wall, desk, shirt and cheeks.
    A direction pattern on the light, sampled where each depth point sits.
13. S. **Dawn to midnight.** He drags his hand across the air and the sun crosses his room, warm and long at both ends.
    Hand position maps to direction and colour of one large, far light.
14. S. **Glass orb, live embers.** He drops it; it shatters and each shard keeps glowing on the desk, lighting him from below.
    Shatter is already planned; the brightest shards carry small lights.
15. M. **Paint with light.** He pinches and writes in the air; the neon stroke hangs there, lights him, and he can duck behind it.
    Hand path becomes a tube with depth hiding, lit by up to 8 sphere lights along it.
16. M. **Laser sword.** A blade grows from his fist, hums, and its colour wraps his face as he swings past it.
    Line of sphere lights along the palm axis, motion blur from the last poses.
17. M. **Firefly on the finger.** A small swarm drifts around the room and one lands on his outstretched finger, lighting the nail.
    Physics particles with steering, the fingertip as target, the nearest few cast light.
18. M. **Lantern on a string.** A lamp swings from his fingertip and the whole room's shadows rock with it.
    Pendulum joint in the physics engine, the bob is the light.
19. M. **Window blinds with his hands.** He frames a rectangle with two hands and it becomes a slatted window striping his face.
    Two-hand pose sets an area light with a stripe mask, traced against depth.
20. M. **Marble flood.** Hundreds of glowing marbles pour down, pile on the desk, roll off the edge and bounce off his hands.
    Instanced physics balls on room planes and hand colliders; cluster them into a few lights.
21. M. **Paintball light.** Each bounce leaves a glowing splat that stays on wall, desk or chair and keeps lighting the spot.
    Collision point and normal become a glowing decal; only the newest few also cast light (8 at most).
22. M. **Soap bubbles.** Iridescent bubbles float past, reflect his room, and pop when he pokes them.
    Low-gravity balls, a thin-film shader over the camera image, fingertip collision.
23. M. **Chrome ball.** He holds a mirror sphere and sees his own face curved in it.
    Reflect rays into the depth-textured room; unseen directions are guessed.
24. M. **Keep it up.** A balloon drifts down and he heads it back up; it lights his hair as it nears.
    Face mesh and hands as moving colliders, glowing balloon material.
25. M. **Cameraman's trick.** He says or picks "that film look" and floating lamps fly into place; he can grab and nudge each.
    The plan's copy-a-still lighting, shown as physical orbs so the setup is visible.
26. M. **Door ajar.** A crack opens in the wall and a blade of warm light falls across the room and over him.
    Draw on the fitted wall plane with a thin area light behind it.
27. M. **Underwater.** A water line rises past his face, caustics ripple over his skin and the wall, bubbles leave his mouth.
    Animated pattern on the light, depth fog, mouth from the face mesh.
28. L. **Shadow theatre.** His hand shadow on the wall becomes a rabbit that hops off and runs along the desk.
    Hand pose classifies the puppet; the creature is a new animated shadow on room planes.
29. L. **A second person made of light.** A small glowing figure walks his desk, hides behind the mug and climbs onto his palm.
    Animated character on the collision surface and hand, carrying a soft light.
30. L. **Portal.** A hole opens in his wall into another lit space whose colour spills onto him, and balls roll through.
    Needs a second rendered scene behind the wall plane and physics that crosses over.
