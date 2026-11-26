# ParkinsonPKPD — Interactive Closed-Loop QSP Digital Twin & Dosage Optimization Showcase

**Live Interactive Demo:** https://tuanucsb.github.io/ParkinsonPKPD-demo/

An interactive client-side Quantitative Systems Pharmacology (QSP) research showcase illustrating how coupling **peripheral & blood-brain barrier levodopa pharmacokinetics**, **multi-nutrient meal physiology (`LAT1` competition, CCK/GLP-1 pyloric closure, post-prandial hypotension)**, **cortical dopamine–acetylcholine cognition circuits**, and **Early-Onset PD pharmacogenomics (`PRKN`, `LRRK2`, `GBA1`, `COMT`)** enables closed-loop live dosage optimization from minute-by-minute wearable & diary tracking.

> **Research Disclaimer:** All simulations run client-side on synthetic reference data (**Patient 1**, born 1964, age 62, Early-Onset PD, 14.5-year duration) grounded in 18 peer-reviewed PubMed clinical pharmacology studies. This software is a scientific modeling and educational showcase, not autonomous medical prescribing software.

## Highlights Illustrated in the Live Webpage

1. **Five-Stage Mechanistic QSP Architecture (`Tab 1`)**: Explains why standard pulsatile oral dosing collapses after 14.5 years of presynaptic `VMAT2` loss ($t_{1/2,k_{e0}} = 22.5\text{ min}$) and how micro-fractionation, meal de-collision, peripheral `COMT` inhibition, NMDA dyskinesia shielding, and cortical cholinergic support restore therapeutic stability.
2. **14-Day Minute-by-Minute Live Optimization Replay (`Tab 2` — 20,160 Simulated Minutes)**: Interactive replay of **Stage A (Recursive Bayesian MAP Parameter Estimator)** shrinking posterior parameter uncertainty from $\pm 30.1\% \rightarrow \pm 4.4\%$ and **Stage B (Trust-Region Model Predictive Control)** expanding Good Motor ON time from **4.40 h/day to 14.30 h/day** while eliminating troublesome dyskinesia (**1.92 h $\rightarrow$ 0.00 h**).
3. **Interactive 24-Hour Digital Twin & In-Browser MPC Auto-Optimizer (`Tab 3`)**: Real-time ODE solver with 1-click live Trust-Region MPC coordinate-ascent optimization and local browser persistence (`IndexedDB` + `localStorage` + shareable `#state=` URLs).
4. **Early-Onset PD Pharmacogenomics & Device-Aided Therapy Stratification (`Tab 4`)**: Client-side `.vcf` / 23andMe parser and clinical suitability comparison between **Bilateral STN/GPi-DBS** and **24-Hour Subcutaneous Foslevodopa Infusion (`Vyalev`)**.
5. **PubMed-Grounded Clinical Knowledgebase (`Tab 5`)**: Searchable catalog of 18 peer-reviewed PubMed PK/PD, gastrointestinal, cholinergic, and clinical trial studies.
6. **Full Patient 1 Companion App ([`companion.html`](https://tuanucsb.github.io/ParkinsonPKPD-demo/companion.html))**: Voice logging (English & Vietnamese), 1-tap tremor-friendly meal/motor/cognition tracker, 20-second Stroop executive clarity mini-test, and multi-engine local backup hub.
