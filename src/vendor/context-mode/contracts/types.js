// impl/01 §2, impl/00 §3.1 verbatim. Pure types: no runtime code.
                                           
                                                
                                           

                                                                                                     // ADR-0001, PRD §10.1
                                                            // PreCompact: pending_compact on gemini, copilot-cli, vscode (ADR-0009 §6); Usage: OpenCode step-finish cost row (D-M5-arch-2); Stop: Codex turn end, empty reply (D-1323-CODEX-STOP-1)

                                     
                                           
                 
                    
              
                                                                        
                                                       
                                                                                                                           
                                                                                                                              
                                                                      
                                              
                                             
                                         
                
 

                           
                                                                                        
                                                                                                                 
                                 
                  
 

// persistedPath (D-M2-SHAPE-2): the host kept the whole output in this file and `text` is only its head.
// blocks (D-M2-MCP-1): the host gave an MCP content-block array; a replace must be one text block.
// keep: a block is not text (image, resource), so the original result stays.
                                                                                                                                                                                                 
// shape (D-M2-MCP-1, D-CC-SHAPE-1, D-R33-CC-SHELL-1): the native tool object (Bash, Read file, Grep, Glob, WebFetch) as the host gave it; a replace keeps its fields and swaps the text field.

                      
                     
                                                   
                                                                                                                                     
                                                                                                                                     
                                                                // case C, PostToolUse updatedToolOutput (ADR-0016)

// native shape produced by adapter.encode; stderr is set by the kiro encode (exit 2 returns STDERR to the agent,
// Kiro CLI 2.x reference; D-HF-KIRO-SHELL-1) and by an in-process hook failure, with its error label (D-1477-INPROC-STDERR-1):
// the entry shows that line through the host's own channel, and hook.ts prints it when the hook runs as a subprocess.
                                                                                                 

                                                                                               // ADR-0009 §1 + GP10 + DECISIONS-r6 D3
                             
                                                                    
                                                                                
                                                                                 
                                                                                         
                                                                                                                              
                                                                                                                                                        
 
                                                                                   
/**
 * #1457: the journal fields the state block reads (renderState, buildCandidates). A JournalRow is one; readStateRows
 * gives rows with only these fields, and key, tool and body only where the block uses them (D-1457-LEAN-READ-2).
 */
                                                                                                                          

                                 
                                                                                 
                                                                   
                                                     
                                                            
                                                                                       
                 
                            
 
                                                                                                                                  

                                                                                                                                                                                                                                                                                                                               // hostMajor: the host major version the in-process entry knows from the loader that called it, OpenCode server = 1, setup = 2 (D-1482-OC1-UPDATE-1); callId: the host's id of this call (D-1440-CC-SUBAGENT-1); hostRoots: folders the host granted this call besides the project (D-1398-HOST-ROOTS-1); piCwd: Pi ctx.cwd (D-R38-PI-D7-1); hostPermission: D-1331-OC-PERM-1; agent: the --agent id, so ctx_doctor answers when project throws (D-1410-DOCTOR-NO-PROJECT-1)
/** D-1331-OC-PERM-1: "wired" = the host permission check runs before each ctx_* tool; "missing" = the host build has no plugin permission API. */
                                                 
// DEVIATIONS D-M2-2: the handler supplies the journal facts only it knows; the server stays the one
// write path and uses the D-M1-T10-1 defaults when `journal` is absent.
                                                                                                                     
// outsideRoot: the reply refused a path outside the project and hostRoots, so the server may ask the host for its roots (D-1398-HOST-ROOTS-1).
                                                                                                                                
                                                                                                                                                                                                     

// ADR-0020: "package" = file inside the installed package dir; "home-file"/"home-dir" = path under HOME;
// "in-process" = plugin entry the host loads from the package dir.
                                                                                            
                                                                             

                             
              
                                                                                                                
                                   
                                                                                                                                                                                                  
                                                                                                                                                                                            
                                                                                                                  
                                                                                                  
                                                                                           
                                                                                                                                                                                               
                        
                                           
                                                                                                          
                                                                                        
                                           
                                                                          
 

// Store handle (impl/02 §6; signatures per impl/00 §4, DEVIATIONS D-M1-1).
                           
                    
                     
               
                                                                                                      
 

// ContentStore types (impl/05 §0 verbatim).
                                                    
                            
                                                                                      
                                                                             
                                                       
 
                                                                                    
                                                             
                                                                                                                      

// ctx_search sort:"timeline" rows (ADR-0009 §8.1, DECISIONS-r9 M14-M18, DEVIATIONS D-M2-3).
// One row shape for the three sources the timeline merges: ContentStore ("content"), SessionDB
// ("session", journal rows) and the host's auto-memory files ("memory").
                                                  
                                                              
                              
                         
                                                                                                           
                                                                                  
                                                                           
                                                                                   
                                                                           
                                                                                
 

// M2 tool inputs: the TS shapes of the zod schemas in src/core/tools/registry.ts
// (impl/04 §2.1, §3.1; impl/05 §3, §6, DECISIONS-r9 V23). The schema is the runtime check.
                               
                                                                                                                                        
               
                
                  
                                                                             
                       
                    
 
                                                                      
                                                                                                   // exactly one of path/content/url (ONE_OF_INPUT)
                                 
                    
                      
                  
                                                                                    
                    
                                                                                                           
 

// M3 enforcement parser types (impl/08 §1.1, §2.1, §2.2, §2.3 step 2a, §3.1, §6.2).
// "op": && || ; | ( )   "io": > >> < 2> 2>&1 &> << <<-
// "unhandled": a span the lexer does not read as a command: [[ ]] (( )) $( ) ` ` and a heredoc body.
                                                           
                                                                                     

                                
                                                                       
                 
                                                                                         
                                                                                                      
                                                                     
                                                                                                          
                                                                                 
                                                                                   
                                                                                                                        
 

// DECISIONS-r9 P2: the only six ParseError codes.
                                 
                                                                                                                      
                         
                                                                                           
                                                  

                                                               // impl/08 §6.2 denyMessage kind

// M4 tools-session (impl/06 "Shared types"; DEVIATIONS D-M4-arch-2: compaction reads JournalRow, so no EventRow).
                              
                  
                 
                   
               
                      
                      

                            
                            
              
               
                                                    
                                                      
                                                                                
                                                                      
 

                                                    
                           
 

// M4 tool inputs (impl/06 §4-§6; zod schemas in src/core/tools/registry.ts). Handlers take (input, ctx: ToolContext), D-M4-arch-3.
                                                                   
                                  // no fields; any key is STATS_UNKNOWN_FIELD_LINE
                                                                                         // exactly one (impl/06 §6 step 1)

// tools-ops (impl/07 §0, A-T1; ADR-0010, ADR-0011)
                                                                                                                 
                            
                    
                                                                
                                               
                                                                        
                                                                              
 
                                                                           // ADR-0011 §"v1 cleanup"
                                                  
                                                                                  
                                                                                   // one key changed
// impl/07 §2 and §5-§6 exports, named here so ops/ and tools/ share one shape (DEVIATIONS D-M5-C2-2).
                                                         
                                                                                                      
                                                                                  // A-T4
                                   // A-T3: no fields; any key is UNKNOWN_FIELD

/** r3-ledger: one line unit of a stored output, as queryUnits returns it; the MMR pool of recall. */
                                                                                                            
