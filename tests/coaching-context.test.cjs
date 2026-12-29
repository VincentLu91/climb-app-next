const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
let shared;
function handler(name, context) {
  const source = fs.readFileSync(path.join(__dirname, "../app/api", name, "route.js"),"utf8");
  const code=source.replace(/^import .*\n/gm,"").replace(/export async function /g,"async function ")+"\nthis.POST=POST;";
  const c=vm.createContext({Response,Request,console:{warn:()=>{},error:()=>{}},process:{env:{}},...shared,...context});
  vm.runInContext(code,c);
  return c.POST;
}
const request=(body)=>new Request("http://example.invalid/api",{method:"POST",body:JSON.stringify(body)});
const auth = (db)=>({createRequestClient:async()=>({supabase:db,accessToken:"token"}),getRequestUser:async()=>({data:{user:{id:"user-a"}}})});
function dbWith(result, traces) {
  return {from(table) {
    const query={table,filters:[],selected:"",limit:undefined,action:"select"};
    const q={
      select:(value, options)=>{query.selected=value;query.selectOptions=options;return q},
      eq:(...args)=>{query.filters.push(["eq",...args]);return q},
      neq:(...args)=>{query.filters.push(["neq",...args]);return q},
      not:(...args)=>{query.filters.push(["not",...args]);return q},
      is:(...args)=>{query.filters.push(["is",...args]);return q},
      lt:(...args)=>{query.filters.push(["lt",...args]);return q},
      in:(...args)=>{query.filters.push(["in",...args]);return q},
      order:(...args)=>{(query.orders??=[]).push(args);return q},limit:(n)=>{query.limit=n;return q},
      insert:(v)=>{query.action="insert";query.value=v;return q},
      update:(v)=>{query.action="update";query.value=v;return q},
      maybeSingle:async()=>finish(),single:async()=>finish(),then:(resolve)=>resolve(finish()),
    };
    function finish(){traces.push(query);return result(query)}
    return q;
  }};
}
const memory={active_limiter:"OTHER_PROJECT_CUE",progress_note:"Older footwork",current_experiment:"Global test",next_attempt_test:"Global outcome"};
async function video(options={}) {
  const traces=[],adminTraces=[], provider=[];
  const db=dbWith(q=>{
    if(q.table==="climber_progress_state") return {data:options.memory??memory};
    if(q.table==="profiles") return {data:options.profile??{height_cm:175,experience_level:"intermediate",typical_grade:"V3",goals:[],weaknesses:[]}};
    if(q.table==="analyses"){
      assert.ok(q.filters.some(f=>f.join()==="eq,uploads.user_id,user-a"));
      assert.ok(q.filters.some(f=>f.join()==="eq,uploads.coaching_session_id,project-a"));
      assert.ok(q.filters.some(f=>f.join()==="eq,status,completed"));
      if(q.filters.some(f=>f.join()==="eq,uploads.media_type,video")){
        assert.ok(q.filters.some(f=>f[0]==="lt"&&f[1]==="uploads.attempt_number"&&f[2]===(options.attemptNumber??4)));
        if(options.historyError) return {error:Error("unavailable")};
        return {data:options.rows??[
          {uploads:{attempt_number:3},result:"LATEST_SAME_PROJECT_CUE"},
          {uploads:{attempt_number:2},result:"EARLIER_SAME_PROJECT_CUE"},
          {uploads:{attempt_number:1},result:"INITIAL_ATTEMPT"},
          {uploads:{attempt_number:1},result:"DUPLICATE"},
        ]};
      }
      return {data:{result:options.wall??"WALL_NOTES"}};
    }
    if(q.table==="chat_history"){
      assert.ok(q.filters.some(f=>f.join()==="eq,user_id,user-a"));
      assert.ok(q.filters.some(f=>f.join()==="eq,coaching_session_id,project-a"));
      return {data:options.notes??[{message:"Attempt 4"},{message:"USER_STUCK_ON_BLUE_HOLD"}]};
    }
    throw Error(q.table);
  },traces);
  const admin=dbWith(q=>({data:{id:"job-a"},error:null}),adminTraces);
  const post=handler("analyze",{...auth(db),hasAvailableCredits:async()=>options.credits!==false,getSupabaseAdmin:()=>admin,fetch:async (url,init)=>{provider.push(JSON.parse(init.body));if(provider.at(-1).prompt.length>5000)return Response.json({detail:[{msg:"String should have at most 5000 characters"}]},{status:422});return Response.json({request_id:"req"})}});
  const r=await post(request({videoUrl:"https://example.invalid/vid",sessionId:options.oldClient?undefined:"project-a",attemptNumber:options.attemptNumber??4,previousAnalysisText:"CLIENT_SUPPLIED_CUE",previousSessionFocus:options.previousFocus??"OLD_PROJECT_FOCUS"}));
  return {status:r.status,provider,traces,adminTraces};
}
(async()=>{
  shared=await import("../lib/coaching-context.mjs");
  let r=await video();
  assert.equal(r.status,200);assert.equal(r.provider.length,1);
  const prompt=r.provider[0].prompt;
  for(const text of ["LATEST_SAME_PROJECT_CUE","EARLIER_SAME_PROJECT_CUE","INITIAL_ATTEMPT","WALL_NOTES","USER_STUCK_ON_BLUE_HOLD","OTHER_PROJECT_CUE","Experiment check:","observable success check"]) assert.ok(prompt.includes(text),text);
  assert.ok(!prompt.includes("CLIENT_SUPPLIED_CUE"));assert.ok(!prompt.includes("DUPLICATE"));
  assert.ok(prompt.indexOf("INITIAL_ATTEMPT")<prompt.indexOf("LATEST_SAME_PROJECT_CUE"));
  assert.ok(prompt.indexOf("Observed:")<prompt.indexOf("Experiment check:"));
  assert.ok(prompt.includes("A cue not visible is not proof"));
  assert.ok(prompt.includes("alternative beta"));
  assert.ok(prompt.includes("reconsider it"));
  assert.ok(prompt.includes("A failed send can still be progress"));
  console.log("Retry: authenticated same-project history + wall/context, old global cue demoted, one provider call");
  r=await video({attemptNumber:1,rows:[]});
  assert.equal(r.status,200);assert.ok(r.provider[0].prompt.includes("WALL_NOTES"));
  assert.ok(!r.provider[0].prompt.includes("CLIENT_SUPPLIED_CUE"));
  assert.ok(!r.provider[0].prompt.includes("Previous focus check:"));
  console.log("First attempt: no fabricated prior attempts");
  r=await video({historyError:true}); assert.equal(r.status,200); assert.ok(r.provider[0].prompt.includes("CLIENT_SUPPLIED_CUE"));
  r=await video({oldClient:true}); assert.equal(r.status,200); assert.ok(r.provider[0].prompt.includes("CLIENT_SUPPLIED_CUE"));
  console.log("Older client and failed history lookup: existing fallback");
  r=await video({credits:false}); assert.equal(r.status,402);assert.equal(r.provider.length,0);assert.equal(r.adminTraces.length,0);
  console.log("No credit: no paid provider call, no queued job");

  // Replicate the provider's strict input limit with long saved evidence,
  // including characters that expand during serialization.
  for (const fill of ["Long climbing feedback. ".repeat(250), '\"\\\t🧗'.repeat(1000), "漢字".repeat(3000)]) {
    const long = {
      rows: [
        {uploads:{attempt_number:3},result:"LATEST_OBSERVATION "+fill+" NEXT_CUE_KEEP_FEET_ON"},
        {uploads:{attempt_number:2},result:"OLDER_ATTEMPT_2 "+fill+" CUE_TWO"},
        {uploads:{attempt_number:1},result:"OLDER_ATTEMPT_1 "+fill+" CUE_ONE"},
      ],
      wall:"WALL_NOTES "+fill,
      notes:[{message:"CURRENT_NOTE "+fill},...Array.from({length:5},(_,i)=>({message:"NOTE_"+i+" "+fill}))],
      memory:{active_limiter:fill,progress_note:fill,current_experiment:fill,next_attempt_test:fill},
      profile:{height_cm:175,experience_level:"intermediate",typical_grade:"V3",goals:[fill],weaknesses:[fill]},
      previousFocus:fill,
    };
    r=await video(long);
    assert.equal(r.status,200);
    const p=r.provider[0].prompt;
    assert.ok(p.length<=4800, `actual length ${p.length}`);
    assert.ok(p.includes("LATEST_OBSERVATION"));
    assert.ok(p.includes("NEXT_CUE_KEEP_FEET_ON"),"retain latest cue at end of long feedback");
    assert.ok(p.includes("CURRENT_NOTE"));
    assert.ok(p.includes("Experiment check:"));
    assert.ok(p.endsWith("Next attempt: <one feasible action and success check, or one specific question>"),"format intact");
    console.log("Long/escaped/Unicode history: final prompt",p.length,"characters; current cue and instructions preserved");
  }

  const field=await video({
    rows:[
      {uploads:{attempt_number:3},result:"Observed: reached upper volume without securing it. Next attempt: right hip inward."},
      {uploads:{attempt_number:2},result:"Observed: tried dynamic reach and touched target."},
      {uploads:{attempt_number:1},result:"Did not initiate reach."},
    ],
    notes:[
      {message:"I hit my right knee.",uploads:{attempt_number:4,media_type:"video"}},
      {message:"My friend suggested jumping instead. I am worried about hitting my face."},
      {message:"Maybe the left hip instead; the hole is on the left."},
    ],
  });
  const f=field.provider[0].prompt;
  for(const fragment of ["attached to attempt 4","I hit my right knee","friend suggested jumping","left hip instead","touched target","right hip inward"]) assert.ok(f.includes(fragment),fragment);
  console.log("Field-test fixture: alternative beta, exact attempt-linked note and earlier observations retained");

  async function photo({note="Yellow V3 beside the triangular volume",credits=true,providerStatus=200,output="Look at the hold above the volume."}={}) {
    const calls=[];
    const db={from:()=>{throw Error("Photo analysis must not read old progression state")}};
    const post=handler("analyze-image",{
      ...auth(db),
      hasAvailableCredits:async()=>credits,
      spendCredits:async(args)=>{calls.push({charge:args});return true},
      fetch:async(url,init)=>{calls.push({request:JSON.parse(init.body)});return Response.json({output},{status:providerStatus})},
    });
    const r=await post(request({imageUrl:"https://example.invalid/wall",prompt:note}));
    return {status:r.status,calls};
  }
  let image=await photo();
  assert.equal(image.status,200);
  assert.equal(image.calls.length,2);
  assert.equal(image.calls[1].charge.amount,1);
  assert.equal(image.calls[1].charge.reason,"image_analysis");
  const photoPrompt=image.calls[0].request.prompt;
  assert.ok(photoPrompt.includes("Yellow V3 beside the triangular volume"));
  assert.ok(photoPrompt.includes("at most 90 words"));
  assert.ok(photoPrompt.includes("tentative"));
  assert.ok(!photoPrompt.includes("OTHER_PROJECT_CUE"));
  assert.equal(image.calls[0].request.model,"google/gemini-3.8-flash");
  assert.equal(image.calls[0].request.reasoning,true);
  image=await photo({note:null});
  assert.equal(image.status,200);assert.ok(image.calls[0].request.prompt.includes("No route description supplied."));
  image=await photo({credits:false});assert.equal(image.status,402);assert.equal(image.calls.length,0);
  image=await photo({providerStatus:422});assert.equal(image.status,422);assert.equal(image.calls.length,1);
  image=await photo({output:"  "});assert.equal(image.status,502);assert.equal(image.calls.length,1);
  image=await photo({note:'"\\\t🧗'.repeat(5000)});
  assert.equal(image.status,200);
  assert.ok(image.calls[0].request.prompt.length<4000);
  console.log("Photo: current note only, optional identification, unchanged model and charge only on valid output");

  async function chatCase({question="Maybe my left hip instead?",history,fill="",missingProject=false}={}) {
    const calls=[],traces=[];
    const latest="Observed: reached the upper volume. Next attempt: right hip inward.";
    const rows=Array.from({length:12},(_,i)=>({upload_id:"v"+i,uploads:{media_type:"video",attempt_number:100-i},result:i===0?latest:"Earlier observation "+i+" "+fill}));
    const stored=history??[
      {sender:"User",message:question},
      {sender:"ChatGPT",message:latest,coaching_helpful:false},
      {sender:"User",message:"I hit my right knee."},
      {sender:"User",message:"My friend suggested jumping instead."},
      {sender:"User",message:"I am worried about hitting my face."},
      ...Array.from({length:43},(_,i)=>({sender:i%2?"User":"ChatGPT",message:"Old turn "+i+" "+fill})),
    ];
    const db=dbWith(q=>{
      if(q.table==="coaching_sessions")return {data:q.selected==="id, project_name"?(missingProject?null:{id:"project-a",project_name:"Red V3"}):{session_summary:"Past footwork "+fill,next_session_focus:"old project cue"}};
      if(q.table==="climber_progress_state")return {data:memory};
      if(q.table==="uploads"){
        assert.ok(q.selectOptions.head);
        assert.ok(q.filters.some(f=>f.join()==="eq,user_id,user-a"));
        assert.ok(q.filters.some(f=>f.join()==="eq,coaching_session_id,project-a"));
        return {count:100};
      }
      if(q.table==="analyses"){
        assert.ok(q.filters.some(f=>f.join()==="eq,uploads.user_id,user-a"));
        assert.ok(q.filters.some(f=>f.join()==="eq,uploads.coaching_session_id,project-a"));
        assert.ok(q.filters.some(f=>f.join()==="eq,status,completed"));
        const isPhoto=q.filters.some(f=>f.join()==="eq,uploads.media_type,image");
        assert.equal(q.limit,isPhoto?1:12);
        return isPhoto?{data:[{uploads:{media_type:"image"},result:"WALL "+fill}],count:5}:{data:rows,count:90};
      }
      if(q.table==="chat_history"){
        assert.equal(q.limit,48);
        assert.equal(q.orders[0][1].ascending,false);
        assert.ok(q.filters.some(f=>f.join()==="eq,user_id,user-a"));
        assert.ok(q.filters.some(f=>f.join()==="eq,coaching_session_id,project-a"));
        return {data:stored,count:2000};
      }
      throw Error(q.table);
    },traces);
    const chat=handler("chat",{...auth(db),fetch:async(url,init)=>{calls.push(JSON.parse(init.body));return Response.json({message:{content:[{type:"text",text:"Reply"}]}})}});
    const response=await chat(request({sessionId:"project-a",message:question}));
    return {response,calls,traces,latest,question};
  }
  let chat=await chatCase();
  assert.equal(chat.response.status,200);
  const data=await chat.response.json();
  assert.equal(data.attemptCount,100);assert.equal(data.analysisCount,95);assert.equal(data.chatMessageCount,2000);
  let messages=chat.calls[0].messages;
  let system=messages[0].content;
  assert.equal(messages.at(-1).content,chat.question);
  assert.ok(!system.includes(chat.question),"current question not duplicated");
  assert.equal(system.split(chat.latest).length-1,1,"analysis not duplicated");
  for(const fragment of ["Wall photo observations","Video attempt 100 (marked unhelpful)","I hit my right knee","friend suggested jumping","worried about hitting my face","not access to the original footage","reassess the assumption","as independent evidence"]) assert.ok(system.includes(fragment),fragment);
  console.log("Chat: current question, climber's reports, distinct video and photo evidence, ratings and counts");

  // Reproduce the live same-project challenge: a painful earlier cue and
  // multiple confident coach restatements must not override the latest request.
  const alternativeQuestion = "My friend suggested using upward momentum instead. Why don't we explore that approach rather than focusing on my hips?";
  chat = await chatCase({question:alternativeQuestion,history:[
    {sender:"User",message:alternativeQuestion},
    {sender:"ChatGPT",message:"Keep turning the right hip inward; the left hip will not work."},
    {sender:"User",message:"I tried turning my right hip inward and hit my right knee."},
    {sender:"ChatGPT",message:"Right hip inward is the primary fix."},
    {sender:"User",message:"My friend suggested jumping to the upper volume."},
  ]});
  assert.equal(chat.response.status,200);
  messages=chat.calls[0].messages;
  system=messages[0].content;
  assert.equal(messages.at(-1).content,alternativeQuestion);
  for(const fragment of ["set aside the earlier cue","do not require them to combine it","do not recommend repeating that cue","40–90 words","unless the climber explicitly requests","hit my right knee","friend suggested jumping","END REFERENCE DATA."]) assert.ok(system.includes(fragment),fragment);
  assert.ok(system.endsWith("Aim for 40–90 words unless more detail is requested or necessary."));
  assert.ok(JSON.stringify(messages).length<=shared.MAX_CHAT_MESSAGE_CHARS);
  console.log("Chat: alternative beta and discomfort override earlier hypotheses; concise reply instructions preserved");


  for(const fill of ["Long earlier feedback. ".repeat(1000), '\"\\\t🧗'.repeat(2000), "漢字".repeat(5000)]) {
    chat=await chatCase({fill});
    assert.equal(chat.response.status,200);
    messages=chat.calls[0].messages;
    system=messages[0].content;
    assert.ok(JSON.stringify(messages).length<=shared.MAX_CHAT_MESSAGE_CHARS);
    assert.equal(messages.at(-1).content,chat.question);
    assert.ok(system.includes("I hit my right knee"));
    assert.ok(system.includes(chat.latest));
    assert.ok(system.includes("friend suggested jumping"));
    console.log("Long chat history: serialized messages",JSON.stringify(messages).length,"characters; recent constraint and cue preserved");
  }
  chat=await chatCase({history:[]});
  assert.equal(chat.response.status,200);assert.equal(chat.calls[0].messages.at(-1).content,chat.question);
  chat=await chatCase({question:"x".repeat(20000)});
  assert.equal(chat.response.status,400);assert.equal(chat.calls.length,0);
  chat=await chatCase({missingProject:true});
  assert.equal(chat.response.status,404);assert.equal(chat.calls.length,0);

  let progressPrompt, rpcCount=0;
  const progress=handler("update-progress",{...auth(dbWith(()=>({data:memory}),[])),hasAvailableCredits:async()=>true,
    fetch:async(url,init)=>{progressPrompt=JSON.parse(init.body).messages[0].content;return Response.json({message:{content:[{type:"text",text:"ACTIVE_LIMITER: Foot slips\nPROGRESS_NOTE: Not enough evidence to compare\nCURRENT_EXPERIMENT: Change foot angle\nNEXT_ATTEMPT_TEST: Foot stays on"}]}})},
    getSupabaseAdmin:()=>({rpc:async(name,args)=>{rpcCount++;assert.equal(name,"save_climber_progress_with_credit");assert.equal(args.p_next_attempt_test,"Foot stays on");return {data:true}}})});
  const pr=await progress(request({analysisText:"A foot slipped."}));assert.equal(pr.status,200);assert.equal(rpcCount,1);
  assert.ok(progressPrompt.includes("inconclusive"));
  assert.ok(progressPrompt.includes("Multiple restatements"));
  assert.ok(progressPrompt.includes("incremental progress"));
  assert.ok(progressPrompt.includes("not a record of every attempt"));
  let progressCalls=0;
  let savedArgs;
  const large="x".repeat(12000);
  const boundedProgress=handler("update-progress",{
    ...auth(dbWith(()=>({data:{active_limiter:large,progress_note:large,current_experiment:large,next_attempt_test:large}}),[])),
    hasAvailableCredits:async()=>true,
    fetch:async(url,init)=>{
      progressCalls++;
      const body=JSON.parse(init.body);
      assert.ok(JSON.stringify(body.messages).length<18000);
      assert.ok(body.messages[1].content.includes("END_CUE"));
      return Response.json({message:{content:[{type:"text",text:`ACTIVE_LIMITER: Unconfirmed ${large}\nPROGRESS_NOTE: ${large}\nCURRENT_EXPERIMENT: ${large}\nNEXT_ATTEMPT_TEST: ${large}`} ]}});
    },
    getSupabaseAdmin:()=>({rpc:async(name,args)=>{savedArgs=args;return {data:true}}}),
  });
  const largeProgress=await boundedProgress(request({analysisText:"Observed: "+large+" END_CUE"}));
  assert.equal(largeProgress.status,200);
  assert.equal(progressCalls,1);
  assert.ok(savedArgs.p_active_limiter.length<=220);
  assert.ok(savedArgs.p_progress_note.length<=600);
  assert.ok(savedArgs.p_current_experiment.length<=240);
  assert.ok(savedArgs.p_next_attempt_test.length<=240);
  assert.ok(savedArgs.p_active_limiter.startsWith("Unconfirmed"));
  const invalidProgress=handler("update-progress",{
    ...auth(dbWith(()=>({data:memory}),[])),
    hasAvailableCredits:async()=>true,
    fetch:async()=>Response.json({message:{content:[{type:"text",text:"Incomplete"}]}}),
    getSupabaseAdmin:()=>{throw Error("Invalid output must not charge/save");},
  });
  const invalid=await invalidProgress(request({analysisText:"Observed: touch"}));
  assert.equal(invalid.status,500);
  console.log("Progress: uncertainty instruction, capped summary, incomplete output not charged, atomic charge/save");
})().catch(e=>{console.error(e);process.exit(1)});
