package catalog

#Model: close({
	authorId:  #Id
	name:      string & !=""
	aliases?:  [...#Slug]
	groupIds?: [...#Id]
	// Maximum active sequence for one generation: provider-counted input plus output.
	contextWindowTokens: int & >0
	// Independent input ceiling; omitted when no narrower ceiling is documented.
	maxInputTokens?: int & >0
	// Maximum generated output inside contextWindowTokens; it does not extend the window.
	maxOutputTokens: int & >0
	// The author's server counts the answer alone against the output limit of a request and reasons
	// past it, so a reply can hold more tokens than its request allows. Omitted otherwise.
	reasonsPastOutputLimit?: true
	inputModalities:         [#Modality, ...#Modality]
	outputModalities:        [#Modality, ...#Modality]
	// The features that the model lacks on every route, and videoRead where it has it, because few
	// models do.
	capabilities?: close({
		#UnsupportedCapabilities...
		videoRead?: true
	})
	reasoning: #Reasoning
	// Omitted when the model has no effort levels.
	reasoningEfforts?: [#ReasoningEffort, ...#ReasoningEffort]
	// The model's shorter effort list on one provider API, such as GPT on Chat
	// Completions, which lacks max. It applies on each route of that API.
	reasoningEffortsByInterface?: close({[#Interface]: [#ReasoningEffort, ...#ReasoningEffort]})
	// Effort levels that the model lacks and that its author's API or tools run as another of its
	// levels, or as no reasoning, each with what it runs as. Stated only where that is not the
	// nearest level that the model has, the higher one of two that are equally near.
	reasoningEffortAliases?: close({[#ReasoningEffort]: "none" | #ReasoningEffort})
	// Omitted when the model accepts no reasoning token budget.
	reasoningMaxTokens?: #ReasoningMaxTokens
	// Omitted when the author does not state what the model does without a reasoning control.
	reasoningDefault?: #ReasoningDefault
	// The author publishes the model's weights for download.
	openWeights: bool
	// The author's page for the published weights. Stated exactly when openWeights is true, except for
	// an unversioned model, because nobody says which of the checkpoints' weights run.
	weightsUrl?: =~"^https://[^\\s]+$"
	// The listed models that the author says this one was made from: by training their weights
	// further, by editing or merging them, or by running them with instructions, tools or compute of
	// its own. Omitted for a model that its author trained from the start, and for one made only from
	// the author's own models that the catalog does not list. A model by another author is always
	// listed here, so the catalog lists that model too, even where nobody serves it: the build
	// derives from these links whose weights a model contains. unknown stands for a model that the
	// author says it used and does not name.
	baseModelIds?: [#Id | "unknown", ...#Id | "unknown"]
	// The refusals that the original weights were trained with were removed, by an edit of the weights
	// or by training, here or already in a base model, and the author says so. Omitted otherwise.
	refusalsRemoved?: true
	// Sampling parameters that the model refuses on every route.
	sampling?: #UnsupportedSampling
	// The shortest prompt, in tokens, that providers cache for this model. Omitted when the author
	// states none or the model has no prompt caching. A deployment can state its provider's own.
	promptCacheMinimumTokens?: int & >0
	// Limits of the model that are narrower than those of its routes.
	inputLimits?: #InputLimits
	// The days for which the model's developer requires each host of the model to keep prompts and
	// responses. A deployment keeps content for the longer of these days and its route's unless it
	// states its own, and an unknown retention stays unknown.
	minimumRetentionDays?: int & >0
	// Whether an account option reaches the model, at each provider that has the option: false takes
	// it away, and true says that it meets the retention above although it keeps content for fewer
	// days, as one that moves the content to the customer's own storage does. The build asks for an
	// answer to each option with fewer days.
	accountOptions?: close({[#Id]: bool})
	// The date of the immutable checkpoint that the model's ID pins, which the owner states or
	// writes into a dated ID whose date it documents as the snapshot's. Omitted otherwise.
	snapshot?: #Date
	// unknown where the author states none. Stogas serves the model all the same.
	releaseDate: "unknown" | #Date
	// The listed model that this one follows in its line, by the author's version names: the
	// version before it that the catalog lists. Omitted for the first listed version of a line.
	succeeds?: #Id
	// Omitted when the model owner has not disclosed it. When the owner states several, the one for
	// the data that gives the model its general knowledge, such as the pretraining cutoff.
	knowledgeCutoff?: #Date
	periods?:         [#Period, ...#Period]
})
