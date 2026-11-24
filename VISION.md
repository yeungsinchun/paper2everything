# Vision

`paper2everything` exists so that students can learn from interactive notes and test their understanding on new exam papers.
It serves students who study from the notes and teachers who manage their exams and classes.
It owns exactly one thing: the workflow that turns source material into a question database, interactive notes, and new exam papers.

## Build the workflow, not a catalogue of subjects

HKDSE Physics is the material the workflow uses to prove it can do the work.
Within the same exam context, another subject belongs when it tests or improves the same workflow for the database, notes, and new papers.
Adding a subject for its own sake is not the goal.
Student pages hide intake notes, internal paths, and draft calculations.
Teaching prose omits item IDs.
The public catalogue at `/qb/` shows item IDs and lets readers copy them.
Teachers can see how confidently the system filed an item under a topic.

## Teach what the question tests

The notes identify what the question-maker meant to test and teach every concept the student needs.
They use words or an example, whichever explains the idea better.
An adapted item addresses a common doubt by preserving the idea or trap and writing a new question around it.
Changing names alone does not make an item new.
The notes explain common mistakes in plain prose rather than copying protected stems, worked solutions, or examiner commentary.
A check tests whether a student can apply what the notes teach.
An authored concept check explains why each wrong option is wrong.
In the notes, DSE quizzes come after the ideas they test.
Existing DSE decks keep their feedback without requiring explanations for each wrong option.
An interaction that teaches or assesses a concept earns its place when it helps students understand the idea or reason about it.
A diagram of moving physics shows the motion, following the design system's motion rules.

## Write new papers that fit the exam

A new paper uses past items to guide what it tests, not as questions to shuffle.
It stays inside the syllabus and resembles the past papers for that exam, even when the questions are new.
A different exam context belongs in a separate project on the same site.
Students practise on original questions or work through real past-paper crops by topic in DSE decks and `/qb/`.

## Improve the teaching with teacher review

The workflow uses an official published key without extra teacher approval and includes the published percentage correct when available.
When no official key exists, a teacher approves any model-proposed key through an alert before using it for teacher-managed grading.
Independent model reads advise the teacher but never replace that approval.
Teacher feedback guides later model proposals.
For now, existing DSE self-checks may mark answers from agreeing model runs without separate teacher approval.
The workflow records wrong answers and looks for the misunderstanding behind them.
In authored concept checks, feedback on a wrong answer addresses the likely misunderstanding in the current attempt.
A teacher approves proposed changes to the notes through an alert before the workflow publishes them.
Students can privately revisit their own wrong answers and their likely causes without cluttering the notes.
The teacher dashboard supports the notes and papers it manages and does not take priority over making the notes readable.

## One layout for every book

A shared layout comes before work on a book, and every book uses it.
Edit the shared layout or its source pages, not the generated book pages.
This vision defines what the notes and checks teach.
The [design system](paper2notes/design-system/readme.md) alone governs shared layouts, components, and motion.
Short labels and interface feedback do not limit or replace teaching prose.
When a shared pattern gets in the way of learning, change that pattern in the design system rather than bypassing it on one page.
Pages work at both 1280 by 800 on a laptop and 390 by 844 on a phone.

## Scope

The project does not replace the examining body or the textbook publisher.
It does not republish a reshuffle of existing papers as a new exam.
Review images belong on the pull request they support, not in the repository.

A change aligns when it improves how the workflow teaches a tested idea, checks understanding, or writes a new paper that fits the exam.
It aligns when it presents the teaching students need using the design system's shared layouts, components, and motion.
It aligns when teachers approve model-proposed keys before teacher-managed grading and proposed notes revisions before publication.
A change should be resisted when it adds content that does not improve the workflow.
It should be resisted when a teaching or assessment control does not help students think.
It should be resisted when it presents a copied source item as a new question.
It should be resisted when teacher-managed grading uses a model-proposed key without teacher approval.
It should be resisted when it bypasses shared design rules or cuts teaching prose to fit limits on interface text.
It should also be resisted when it exposes private teacher details on a student page or stores review images in the repository.
