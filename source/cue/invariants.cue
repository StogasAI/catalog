package catalog

// The records as the build completes them: each with the author, provider or model that the path of
// its file names, and a deployment with the facts and the prices that its file shares.
authors:   close({[#Id]: #Author})
groups:    close({[#Id]: #Group})
locations: close({[#LocationId]: #Location})
models:    close({[#Id]: #Model})
providers: close({[#Id]: #Provider})
routes:    close({[#Id]: #Route})
companies: close({[#Id]: #Company})

// The build files each deployment under the provider whose directory holds it, so each one meets its
// provider's upstream fields without a lookup across the catalog, and validation time grows with the
// number of deployments rather than its square.
deploymentsByProvider: close({[#Id]: close({[#Id]: #Deployment})})
deploymentsByProvider: openai?: [#Id]: upstream:             #OpenAIUpstream
deploymentsByProvider: anthropic?: [#Id]: upstream:          #AnthropicUpstream
deploymentsByProvider: chutes?: [#Id]: upstream:             #ChutesUpstream
deploymentsByProvider: azure?: [#Id]: upstream:              #AzureUpstream
deploymentsByProvider: aws?: [#Id]: upstream:                #AWSUpstream
deploymentsByProvider: "google-cloud"?: [#Id]: upstream:     #GoogleCloudUpstream
deploymentsByProvider: "google-ai-studio"?: [#Id]: upstream: #GoogleAIStudioUpstream
