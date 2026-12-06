---
title: Sustainability
description: "How running QA on Macs a team already owns avoids manufacturing new hardware: the self-certified SCI score and what it counts, the annual comparison with physical test devices, which inputs were measured or assumed, and the limits of the claim."
---

# Sustainability

tapflow runs simulators and emulators on Macs a team already owns and shares them through the browser, so a team can test on fewer physical devices without buying new hardware. This page gives tapflow's carbon figures, what each one counts, and where the claim stops holding.

For the iPhone and iPad compared below, most lifetime carbon comes from manufacturing them, not from using them: Apple's [product environmental reports](https://www.apple.com/environment/reports/) put production at 74–76%. This is embodied carbon. [Software Carbon Intensity (SCI)](https://sci.greensoftware.foundation/), an ISO standard (ISO/IEC 21031:2024), counts the emissions from the energy software uses together with a share of its hardware's embodied carbon, per unit of work.

tapflow is self-certified compliant with ISO/IEC 21031:2024 (SCI), verified by the Green Software Foundation ([certificate GSF-SCI-2026-00003](https://badges.greensoftware.foundation/awards/sci/gsf-sci-2026-00003), [public disclosure](https://github.com/Green-Software-Foundation/certification/blob/main/submissions/gsf-sci-2026-00003/disclosure.md)). The self-certified score is 3.79 gCO₂e per QA session-hour (one teammate using one simulator for an hour), and the certificate covers v0.18.0. The foundation checked that the public disclosure is complete. It did not check the figures.

## Using Macs you already have

Reusing a Mac a team already owns, in place of a device farm or a dedicated test server, adds no manufacturing emissions, because the Mac was made already. Its embodied carbon still exists: the SCI score above includes a share of the host Mac's manufacturing carbon in every session-hour. Only the annual comparison below counts it as 0, because that comparison asks what changes when a team adopts tapflow.

## Less reliance on physical devices

Simulators and emulators let a team test many OS versions on one Mac instead of keeping a device for each version. On their own, they help only the people who have a development environment installed. tapflow streams them to a browser, so PMs, designers and backend engineers can test in the same environment without installing anything. That can reduce how many physical devices a team needs.

## Extending hardware lifetime

When a team replaces its computers, a Mac it no longer uses can become the Mac that runs the devices instead of being retired. How many simulators it can run depends mostly on its memory ([Scaling Mac resources](/operate/scaling)). iOS simulators need an Apple silicon Mac, and Android emulators also run on an Intel Mac, though tapflow is not tested there ([Requirements](/operate/requirements)).

Test devices and that Mac also age differently. The comparison below assumes test devices are replaced after the service lives Apple uses (3 years for an iPhone, 4 for an iPad), while the Mac can stay in service as long as it runs a supported Xcode and the simulator runtimes you test on. Over eight years, replacing the four test devices in the comparison below would emit about 2.3 times the embodied carbon of the MacBook Pro measured for the SCI score (its manufacturing, transport and end of life).

## What we measured

The comparison sets four physical test devices (3 iPhone 17 and 1 iPad (A16)) against four simulators on one Mac the team already owns, for 1,000 hours of QA a year (4 hours a day on 250 days), 30% of it interacting. It assumes that adopting tapflow buys no new Mac, does not bring the Mac's replacement forward, and lets the team buy fewer test devices. A team that keeps using test devices it already owns saves less. Manufacturing carbon is spread over each device's expected service life (3 years for an iPhone, 4 for an iPad and a Mac). The reused Mac adds no manufacturing carbon, so its line is 0. Electricity uses Korea's grid factor of 417.3 gCO₂e/kWh (2023).

The table shows one of the four scenarios below: all four simulators draw the interaction power at once for all of the interacting time (the most cautious simulator assumption: more power than one person on one simulator would draw), and the devices charge daily.

| kgCO₂e per year | 4 test devices | tapflow |
|---|---:|---:|
| Manufacturing | 55.5 | 0 (no new hardware) |
| Electricity | 12.7 | 17.9 |
| Total | 68.2 | 17.9 |

The comparison was run under four scenarios, varying how much each extra simulator draws and whether the devices charge daily or three times a week. In all four, annual emissions were about 71–77% lower with tapflow.

On electricity alone, tapflow uses more in every scenario, because a Mac kept on all year draws more than charging a few devices. The whole difference comes from not manufacturing new hardware.

The inputs are of different kinds:

| Input | Kind |
|---|---|
| Added chip power with a session open and the screen still: −0.02 W, within the spread of the readings (standard deviation 0.14–0.29 W) | Measured |
| Added power while scrolling continuously: +4.5 W for the chip (CPU, GPU and Neural Engine), about 5.05 W at the wall, estimated from the chip power with the adapter's 89.5% efficiency | Measured, then converted |
| Manufacturing carbon of each device, the Mac's idle power, the adapter's efficiency, grid factor | External data (Apple, Korea's grid statistics) |
| Interaction 30% of session time, 1,000 session-hours a year, service lives (Apple's figures), each extra simulator adding the same power, daily charging (three times a week in one scenario) | Assumptions |
| Annual totals, the SCI score, ratios | Calculated |

Power was measured on 2026-08-03 with tapflow v0.18.0, on a 14-inch MacBook Pro (M2 Pro, 32 GB) running one iOS simulator, the relay, the agent and the browser. The browser decoded the stream on the same Mac and the scrolling never paused, so this is a heavy case rather than typical use. Android was not measured, and the encoder's power was not measured separately.

The formulas, sources and the comparisons considered and rejected are in [sustainability-carbon-math.md](https://github.com/jo-duchan/tapflow/blob/main/contributing/sustainability-carbon-math.md).

## Limits

- **It draws power.** In all four scenarios, a Mac left on to run simulators uses more electricity than charging the devices it replaces.
- **Buying a Mac to run the devices adds manufacturing carbon.** The 0 in the comparison holds only for a Mac you already own. If you buy one, its embodied carbon (manufacturing, transport and end of life) equals about 6 months of the four devices' manufacturing carbon for a Mac mini, and about 3.5 years for the 14-inch MacBook Pro. The MacBook Pro's embodied carbon is about seven times the Mac mini's, and a laptop also carries a display and a battery.
- **It does not replace every physical device.** A simulator or emulator runs the OS, not the phone's hardware, so features that depend on that hardware still need a real device.
- **Old Macs reach a limit.** tapflow drives iOS simulators through APIs of recent Xcode versions, and each Xcode needs a recent macOS. A Mac that cannot run them cannot run iOS simulators with tapflow. The versions tapflow is tested on are in [Requirements](/operate/requirements).
- **Grid factors vary by region.** The figures above use Korea's grid. Where electricity is produced with lower emissions, both electricity lines shrink and the manufacturing lines stay the same.
- **The scenarios are few.** The 71–77% range comes from four scenarios that vary two inputs. Different device counts or usage would give different figures.

## Related {#related}

- [Scaling Mac resources](/operate/scaling): getting more devices out of the Macs you have
- [Performance & Latency](/reference/performance): the stream's measured bandwidth and decode latency
