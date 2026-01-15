// ============================================
// MEMORY MODULE (memory.js) - ADAPTIVE ROOTS
// ============================================

window.processMemoryChat = async function(userText, apiKey, model, history = [], isQuestionMode = false) {
    const appsScriptUrl = localStorage.getItem("symbiosis_apps_script_url");
    
    // Format history for the prompt
    const historyText = history.map(msg => `${msg.role.toUpperCase()}: ${msg.content}`).join("\n");

    // 1. CALCULATE TODAY'S DATE (New)
    const today = new Date().toLocaleDateString('en-US', { 
        weekday: 'short', 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric' 
    });

    // Helper to clean JSON
    const cleanJSON = (text) => {
        if (!text) return "{}";
        text = text.replace(/```json/g, "").replace(/```/g, "");
        const fb = text.indexOf('{');
        const lb = text.lastIndexOf('}');
        if (fb !== -1 && lb !== -1) return text.substring(fb, lb + 1);
        return text;
    };

    // 1. SYNTHESIZER STEP: Aliases & Strict Formatting
    const synthPrompt = `
    USER_IDENTITY: Arvin, unless said otherwise
    CURRENT_DATE: ${today}
    CONTEXT:
    ${historyText}
    
    CURRENT INPUT: "${userText}"
    
    TASK:
    1. ENTITIES: Return a comma-separated list of ALL people/places involved.
       - Include the implied subject (e.g. if user says "me" or "I' or similar, write "Arvin").

    2. TOPICS: Broad categories (Identity, Preference, Location, Relationship, History, Work).

    3. KEYWORDS: Extract 3-5 specific search terms from the input. Always include synonyms (e.g., if asking for 'favorite', include 'loves', 'likes', 'preference').
       - If user asks "What is Arvin's MBTI?", keywords must be: "Arvin, MBTI"
       - If user asks "Where does Meidy work?", keywords must be: "Meidy, Work, Job, Office"
       - CRITICAL: This is used for database retrieval. Be specific.

    4. FACT: Extract NEW long-term info as a standalone declarative sentence.
       - Write in the third person.
       - CRITICAL: CONVERT RELATIVE TIME TO ABSOLUTE DATES (YYYY or Month YYYY).
       - If user says "2 years ago", calculate the year based on CURRENT_DATE (e.g. if today is 2026, write "In 2024..."). If user says "last month", write the specific month and year.
       - Do NOT use words like "currently", "recently", "ago", or "now". Always anchor to the specific date or era calculated.
       - Example: Instead of "Arvin was dating her," write "In early 2024, Arvin was dating her."
	   - Always write the time in the info unless it's a general fact.
       - If it is a QUESTION, CHIT-CHAT, or NO NEW INFO, return null.
    
    Return JSON only: { 
        "entities": "...", 
        "topics": "...", 
        "search_keywords": "...",  
        "new_fact": "..." (or null) 
    }
    `;

    console.log("🧠 1. Synthesizing Input..."); 

    let synthData = { entities: "", topics: "", search_keywords: "", new_fact: null };
    let retrievedContext = "";

    try {
        // FIXED: Clean URL (No Markdown)
        const synthReq = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "HTTP-Referer": window.location.href, "X-Title": "Symbiosis" },
            body: JSON.stringify({ "model": model, "messages": [{ "role": "system", "content": synthPrompt }] })
        });
        const synthRes = await synthReq.json();
        if (synthRes.choices) {
            synthData = JSON.parse(cleanJSON(synthRes.choices[0].message.content));
            console.log("🧠 AI DECISION:", synthData);
        }
    } catch (e) { 
        console.error("Synthesizer failed", e);
        synthData.search_keywords = userText.split(" ").filter(w => w.length > 3).join(", ");
    }

    // 2. RETRIEVAL STEP (Google Sheets) WITH STICKY CONTEXT
    let finalKeywords = synthData.search_keywords || userText;

    // --- NEW: STICKY CONTEXT LOGIC ---
    // If we are deep in conversation, grab keywords from the LAST AI QUESTION too.
    // This fixes the issue where short answers (e.g., "Yes", "Last year") lose context.
    if (history.length > 0) {
        const lastAiMessage = history.filter(h => h.role === "assistant").pop();
        if (lastAiMessage) {
            // Extract significant words (longer than 4 chars) from the last question
            const contextKeywords = lastAiMessage.content
                .split(" ")
                .filter(w => w.length > 4 && /^[a-zA-Z]+$/.test(w))
                .slice(0, 3) // Take the top 3 words
                .join(", ");
            
            if (contextKeywords) {
                finalKeywords += ", " + contextKeywords;
                console.log("🔗 Sticky Context Added:", contextKeywords);
            }
        }
    }

    // --- ORIGINAL FETCH LOGIC (RESTORED) ---
    if (appsScriptUrl && (finalKeywords || userText.length > 3)) {
        console.log("🔍 2. Searching Google Sheet for:", finalKeywords); 

        try {
            const keywords = finalKeywords.split(',').map(s => s.trim());
            const memReq = await fetch(appsScriptUrl, {
                method: "POST",
                headers: { "Content-Type": "text/plain" }, 
                body: JSON.stringify({ action: "retrieve", keywords: keywords })
            });

            const textRes = await memReq.text();
            let memRes;
            try {
                memRes = JSON.parse(textRes);
            } catch (err) {
                memRes = { memories: [] };
            }

            if(memRes.memories && memRes.memories.length > 0) {
                console.log("📂 Memories Found:", memRes.memories); 
                retrievedContext = "MEMORIES FOUND:\n" + memRes.memories.join("\n");
                window.lastRetrievedMemories = retrievedContext;
            } else {
                console.log("📂 No relevant memories found.");
            }
        } catch (e) { console.error("Memory Retrieval failed", e); }
    }

    // 3. FINAL GENERATION STEP: ADAPTIVE KNOWLEDGE FOREST OR QUESTION
    
    let instructions = `
    You are Arvin's digital companion. 
    1. Answer accordingly. Never use bullet points. Never use tables. Just use pure text.
    2. Construct a KNOWLEDGE GRAPH (FOREST).
    `;

    // --- NEW: LOGIC BRANCH FOR QUESTION MODE ---
    if (isQuestionMode) {
        instructions = `
    You are an inquisitive researcher helping Arvin document his life.
    YOU ARE IN 'INTERROGATION MODE'. 
    
    CRITICAL INSTRUCTION: READ THE HISTORY AND MEMORIES FIRST.
    1. Look at "MEMORIES FOUND" and "CONVERSATION HISTORY".
    2. BEFORE asking a question, check: "Did the user ALREADY answer this in the conversation?"
    3. If the answer exists (even partially), DO NOT ASK IT AGAIN. Move to the next logical follow-up.
    4. If the user just answered a question, acknowledge it briefly ("Understood.", "I see."), then ask a DIFFERENT deepening question.
    
    GOAL:
    - Dig for NEW information only.
    - If the user says "I told you", assume you missed it and ask for clarification on a *detail*, not the main fact.
    - Keep the graph simple (Roots = The Topic, Branches = What you are asking about).
    `;
    }

    const finalSystemPrompt = `
    ${instructions}
    ${retrievedContext}
    
    CONVERSATION HISTORY:
    ${historyText}
    
    User: "${userText}"
    
    STRUCTURE:
    - ROOTS: Array of MAX 3 objects (decide if the user needs more than 1). (Keep it simple).
    - ROOT LABEL: MUST be exactly 1 word. UPPERCASE. (e.g. "MUSIC", not "THE MUSIC I LIKE").
    - BRANCHES: Max 5 branches. Label MUST be exactly 1 word.
    - LEAVES: Max 5 leaves per branch. Text MUST be exactly 1 word.
    
    CRITICAL: DO NOT USE PHRASES. SINGLE WORDS ONLY.
    
    MOODS: [NEUTRAL, AFFECTIONATE, CRYPTIC, WARNING, JOYFUL, CURIOUS, SAD, QUESTION]

    Return JSON: 
    { 
      "response": "...", 
      "mood": "GLOBAL_MOOD",
      "roots": [
         {
           "label": "ROOT_LABEL",
           "mood": "MOOD",
           "branches": [
              { 
                "label": "SUB_TOPIC", 
                "leaves": [ {"text":"DETAIL", "mood":"MOOD"} ] 
              }
           ]
         },
         { ...Optional 2nd Root... }
      ],
      "links": [
         { "source": "ROOT_LABEL_1", "target": "ROOT_LABEL_2" },
         { "source": "SUB_TOPIC_1", "target": "OTHER_LABEL" }
      ]
    }
    `;

    // FIXED: Clean URL (No Markdown)
    const finalReq = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "HTTP-Referer": window.location.href, "X-Title": "Symbiosis" },
        body: JSON.stringify({ "model": model, "messages": [{ "role": "user", "content": finalSystemPrompt }] })
    });
    
    // 4. STORAGE STEP
    if (appsScriptUrl && synthData.new_fact && synthData.new_fact !== "null") {
        fetch(appsScriptUrl, {
            method: "POST",
            mode: 'no-cors', 
            headers: { "Content-Type": "text/plain" },
            body: JSON.stringify({ 
                action: "store", 
                entities: synthData.entities, 
                topics: synthData.topics, 
                fact: synthData.new_fact 
            })
        }).catch(e => console.error("❌ Save failed", e));
    }

    const responseData = await finalReq.json();
    
    // Clean response before returning
    if (responseData.choices && responseData.choices[0]) {
        responseData.choices[0].message.content = cleanJSON(responseData.choices[0].message.content);
    }
    
    responseData.detected_entities = synthData.entities; 
    return responseData;

}