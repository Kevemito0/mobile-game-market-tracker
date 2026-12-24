# My Locked Title

Data of 2026-12-24 · Way of generating: Small and doable, seed 1687270, lab-1, design-1

## Summary

Rooftop greenhouse: run a small greenhouse and decide what to improve. Every room you open gives you new ground, and every building you finish gives you a new member of staff. Your aim: turn a grey roof into a jungle.

What sets it apart: The two mechanics feed each other: every room you open gives you new ground, and every building you finish gives you a new member of staff. Business management is new ground for a Strategy game: it replaces the usual way to get what base / kingdom building needs.

## Gameplay

- Genre: Strategy / Simulation
- What it should feel like: Putting a messy world in order, in a rooftop greenhouse
- Most important decision: Hire, or repair, or advertise
- Goal: Finish the goal of the stage; in the long run, turn a grey roof into a jungle.
- Losing: No punishment in the first minute. After that, what makes you lose: growth breaks what worked before. Restart in one tap.
- Session: Rounds of 5 to 10 minutes

## Audience

People on a bus

## Market research

A first playable version takes about 5 to 10 working days by our effort rules, and stays inside your limits.

### Separate measures (0–100, never added up to a chance of success)

- Market evidence: 52
- Room: 45
- Difference: 23
- Fit of the mechanics: 95
- Small effort: 51
- Evidence we have: 57
- Your taste: 0

## Comparable games

1020 of our 2573 games have no known traits and could not be compared.

We track a small part of all games. A game like this may exist that we have never seen.

- Warline: Sniper Squad: shares Strategy, Base / kingdom building, Modern / city
- Iron Marines Offline Strategy: shares Strategy, Business management, Base / kingdom building
- MONOPOLY GO!: shares Base / kingdom building, Modern / city
- Underground Blossom: shares Base / kingdom building, Modern / city
- Car Driving School Simulator: shares Base / kingdom building, Modern / city
- Tower War - Tactical Conquest: shares Base / kingdom building, Modern / city

## Core loop

- Action: Run a small greenhouse and decide what to improve
- Feedback: A queue becomes a stream of water
- Challenge: Growth breaks what worked before
- Decision: Hire, or repair, or advertise
- Reward: Every room you open gives you new ground
- Progress: Every building you finish gives you a new member of staff
- Again: Tomorrow's shop will look different

### Session

- Start: one clear goal (turn a grey roof into a jungle)
- Middle: protect what you have, or grow
- End: see what you reached, and one new thing to try

### Over weeks

- Learn one new rule at a time
- A reason to return that comes from play, not from a reminder

## Mechanics

- Main mechanic: Business management
- Second mechanic: Base / kingdom building
- Every room you open gives you new ground, and every building you finish gives you a new member of staff.

## Progression

- New rules appear one at a time; no bigger numbers without a new decision
- None in the prototype. Add it only when players replay without it
- One currency (water), earned by playing and spent on choices. No second currency.
- The reward is something to play with: every room you open gives you new ground.
- Start with one rule. Add base / kingdom building after about a minute, then make space and choices tighter.

## Controls

- tap, drag
- Isometric

## Visual direction

Sunlight, glass and many greens. Start with licensed or free assets; draw only what the main interaction needs.

## Monetization options

- Voluntary video ads for a second chance, never in the middle of play
- One purchase that removes ads and supports you

## Risks and counterarguments

- Warline: Sniper Squad already covers most of this idea: Strategy, Base / kingdom building, Modern / city.

### Why would someone keep playing?

- Tomorrow's shop will look different
- It is your place and it is not finished

### Why might someone quit after one minute?

- Progress that stops without paying
- Only pressing upgrade
- Nothing surprising in the first minute

## First playable version

Unity · Seven-day first version · 4.5–8 working days (estimate)

### Must

- Business management with grey boxes: run a small greenhouse and decide what to improve
- A response to every touch: movement, sound, small shake
- Goal and end of a round. No punishment in the first minute. After that, what makes you lose: growth breaks what worked before. Restart in one tap.
- Restart in one tap
- Base / kingdom building, smallest version: only what this needs: Every room you open gives you new ground, and every building you finish gives you a new member of staff.

### Should

- First minute without any text: one rule at a time
- Numbers in one table, so that balance can change without code
- Write down what happens in a round: start, end, reason, second round

### Could

- Sound and simple music with a licence

### Left out

- Shop, ads and purchases
- Accounts, servers and saving online
- Story, cut scenes and voice
- More than one language
- Final art
- Rankings between players
- Multiplayer

## Technical plan

- Boot.unity (settings only)
- Game.unity (one scene for the whole test)
- Result panel inside Game.unity
- GameLoop.cs: Start, end and restart of a round
- TouchInput.cs: Turns touches into: tap
- Customers.cs: Customers
- Stations.cs: Stations
- PricesAndUpgrades.cs: Prices and upgrades
- DayCycle.cs: Day cycle
- PlacementGrid.cs: Placement grid
- BuildingsAndEffects.cs: Buildings and effects
- Needs.cs: Needs
- Balance.asset (ScriptableObject): All numbers in one place
- SessionLog.cs: Local notes on each round. Nothing is sent.
- tap, drag. Input System package, one action map. Touch areas of at least 9 mm.

## How to test it

Players notice within the first minute that every room you open gives you new ground.

- Do they find the main interaction without help?
- Do they start a second round without being asked?
- Can they say what they were trying to do?
- Do they notice this: Every room you open gives you new ground, and every building you finish gives you a new member of staff.

## Evidence

- [E1] AI label: 79 of 1553 games with known traits have Business management; 8 of them are Strategy games. 31 of the 79 were on at least one ranking we read. (Our games with known traits, 2026-12-24)
- [E2] Estimate: Games with this genre and the main mechanic (“Strategy + Business management”, 6 games) reach 48 of 100 on our demand index, likely 40 to 54. 50 is typical. This is about those games, not about your idea. (Opportunity Radar)
- [E3] Estimate: Games with the main mechanic (“Tycoon / management”, 50 games) reach 55 of 100 on our demand index, likely 38 to 65. 50 is typical. This is about those games, not about your idea. (Opportunity Radar)
- [E4] Estimate: Among games with this genre and the main mechanic, there is average competition in our data (52 of 100, higher means more room). We see only part of the market. (Opportunity Radar)
- [E5] AI label: 5 games with known traits have both Business management and Base / kingdom building; chance alone would give about 1.7. (Our games with known traits, 2026-12-24)
- [E6] Observed: 25 of the 69 games with Business management and a known release date came out in the last 12 months. We mostly see games that reached a list, so failed ones are missing. (Release dates stated by the stores)

## Assumptions

- Players notice within the first minute that every room you open gives you new ground.
- Players understand run a small greenhouse and decide what to improve without being told.
- Base / kingdom building makes the main mechanic better, not just longer.
- Somebody who does not know you wants to play a second round.

## What we do not know

- [E7] Growth cannot be judged yet: it needs at least 14 complete days of rankings.
- [E8] We collect no player reviews, so nobody told us that something is missing in existing games.
- [E9] Downloads, revenue, retention and advertising costs of comparable games are not known to us.
- 1020 of our 2573 games have no known traits and could not be compared.
- We track a small part of all games. A game like this may exist that we have never seen.
- Descriptions were not compared for this idea, only traits.
