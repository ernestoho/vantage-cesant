
import React, { useState, useCallback, useRef, useEffect } from 'react';
import { GoogleGenAI, LiveSession, LiveServerMessage, Modality, Blob, FunctionDeclaration, Type } from '@google/genai';
import type { FinancialData, Person, Dependent, Goal } from './types';
import { MicrophoneIcon, SpinnerIcon } from './components/icons';

// Helper functions for audio encoding/decoding as per Gemini docs
function encode(bytes: Uint8Array): string {
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function decode(base64: string): Uint8Array {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
}

async function decodeAudioData(
    data: Uint8Array,
    ctx: AudioContext,
    sampleRate: number,
    numChannels: number,
): Promise<AudioBuffer> {
    const dataInt16 = new Int16Array(data.buffer);
    const frameCount = dataInt16.length / numChannels;
    const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

    for (let channel = 0; channel < numChannels; channel++) {
        const channelData = buffer.getChannelData(channel);
        for (let i = 0; i < frameCount; i++) {
            channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
        }
    }
    return buffer;
}

// FIX: Added createBlob function for efficient audio data handling.
function createBlob(data: Float32Array): Blob {
    const l = data.length;
    const int16 = new Int16Array(l);
    for (let i = 0; i < l; i++) {
        int16[i] = data[i] * 32768;
    }
    return {
        data: encode(new Uint8Array(int16.buffer)),
        mimeType: 'audio/pcm;rate=16000',
    };
}


const initialGoals: Goal[] = [
    { name: 'Realizar una compra importante', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Construir patrimonio para la jubilación', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Comprar una casa nueva', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Crear ahorros para gastos inesperados', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Reducir o saldar la hipoteca', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Financiamiento de la educación', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Ingresos alternativos en caso de discapacidad o fallecimiento', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Ayudar a mantener a los padres ancianos', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Pagar tarjetas de crédito/deudas', shortTerm: false, midTerm: false, longTerm: false },
    { name: 'Empezar un negocio', shortTerm: false, midTerm: false, longTerm: false },
];

const initialData: FinancialData = {
    client: { name: '', age: '', cell: '', email: '', address: '', cityStateZip: '', employer: '', jobTitle: '', years: '' },
    spouse: { name: '', age: '', cell: '', email: '', address: '', cityStateZip: '', employer: '', jobTitle: '', years: '' },
    addressSame: false,
    dependents: Array(4).fill({ name: '', relationship: '', age: '' }),
    goals: initialGoals,
    otherGoal: '',
    urgencyRatings: { cashFlow: '', emergencyFund: '', properProtection: '', estatePreservation: '', retirement: '', debt: '' },
    assets: [{ description: '', marketValue: '', costBasis: '' }],
    financialHeadache: '',
    goalsReviewDate: '',
    monthlyBudget: '',
    savingsPlan: '',
    monthlySavings: '',
    will: '',
    willLastUpdate: '',
    trust: '',
    trustKind: '',
    trustPurpose: '',
    inheritanceExpected: '',
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
    <div className="bg-white p-6 md:p-8 rounded-2xl shadow-lg mb-8">
        <h2 className="text-2xl font-bold text-gray-800 border-b-2 border-blue-600 pb-3 mb-6">{title}</h2>
        {children}
    </div>
);

// FIX: Corrected the onChange prop type to only accept ChangeEvent<HTMLInputElement> as the component only renders an input element.
const FormInput: React.FC<{ label: string; value: string; name: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; placeholder?: string; type?: string; required?: boolean; disabled?: boolean; }> = ({ label, value, name, onChange, placeholder, type = 'text', required=false, disabled=false }) => (
    <div className="mb-4">
        <label className="block text-gray-700 text-sm font-bold mb-2" htmlFor={name}>
            {label} {required && <span className="text-red-500">*</span>}
        </label>
        <input
            className="shadow-sm appearance-none border rounded-lg w-full py-3 px-4 text-gray-700 leading-tight focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
            id={name}
            type={type}
            placeholder={placeholder || label}
            value={value}
            name={name}
            onChange={onChange}
            disabled={disabled}
        />
    </div>
);

const App: React.FC = () => {
    const [formData, setFormData] = useState<FinancialData>(initialData);
    const [isAssistantOpen, setIsAssistantOpen] = useState(false);
    const [assistantStatus, setAssistantStatus] = useState<'idle' | 'connecting' | 'listening' | 'speaking' | 'error'>('idle');
    const [transcript, setTranscript] = useState<{ user: string, model: string }[]>([]);

    const sessionPromise = useRef<Promise<LiveSession> | null>(null);
    const inputAudioContext = useRef<AudioContext | null>(null);
    const outputAudioContext = useRef<AudioContext | null>(null);
    const mediaStream = useRef<MediaStream | null>(null);
    const scriptProcessor = useRef<ScriptProcessorNode | null>(null);
    const nextStartTime = useRef(0);
    const sources = useRef(new Set<AudioBufferSourceNode>());
    
    const currentInputTranscription = useRef('');
    const currentOutputTranscription = useRef('');

    const handlePersonChange = (person: 'client' | 'spouse', e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({
            ...prev,
            [person]: {
                ...prev[person],
                [name]: value
            }
        }));
    };
    
    const handleAddressSame = (e: React.ChangeEvent<HTMLInputElement>) => {
        const checked = e.target.checked;
        setFormData(prev => ({
            ...prev,
            addressSame: checked,
            spouse: {
                ...prev.spouse,
                address: checked ? prev.client.address : '',
                cityStateZip: checked ? prev.client.cityStateZip : '',
            }
        }));
    };
    
    const handleDependentChange = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        const newDependents = [...formData.dependents];
        newDependents[index] = { ...newDependents[index], [name]: value };
        setFormData(prev => ({ ...prev, dependents: newDependents }));
    };
    
    const handleGoalChange = (index: number, term: keyof Omit<Goal, 'name'>) => {
        const newGoals = [...formData.goals];
        newGoals[index][term] = !newGoals[index][term];
        setFormData(prev => ({ ...prev, goals: newGoals }));
    };
    
    // FIX: Corrected the event type to align with the FormInput component's onChange prop.
    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const functionDeclarations: FunctionDeclaration[] = [
      {
        name: 'updateField',
        description: 'Actualiza un campo específico en el formulario. Úsalo para campos de texto simples.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            field: { type: Type.STRING, description: 'La clave del campo a actualizar en el objeto de datos principal. Por ejemplo: "financialHeadache", "monthlySavings".' },
            value: { type: Type.STRING, description: 'El nuevo valor para el campo.' }
          },
          required: ['field', 'value']
        }
      },
      {
        name: 'updatePersonField',
        description: 'Actualiza un campo para el cliente o el cónyuge.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            person: { type: Type.STRING, description: 'A quién pertenece la información, "client" o "spouse".' },
            field: { type: Type.STRING, description: 'El campo a actualizar, por ejemplo: "name", "age", "email".' },
            value: { type: Type.STRING, description: 'El nuevo valor para el campo.' }
          },
          required: ['person', 'field', 'value']
        }
      }
    ];

    const handleToolCall = (toolCall: any) => {
        console.log("Handling tool call:", toolCall);
        const { name, args } = toolCall;
        if (name === 'updateField') {
            const { field, value } = args;
            if (field in formData) {
                setFormData(prev => ({...prev, [field]: value}));
            }
        } else if (name === 'updatePersonField') {
            const { person, field, value } = args as { person: 'client' | 'spouse', field: keyof Person, value: string};
            if ((person === 'client' || person === 'spouse') && field in formData[person]) {
                handlePersonChange(person, { target: { name: field, value } } as React.ChangeEvent<HTMLInputElement>);
            }
        }
    };
    
    const startAssistant = useCallback(async () => {
        if (assistantStatus !== 'idle' && assistantStatus !== 'error') return;

        setAssistantStatus('connecting');
        setTranscript([]);
        
        try {
            const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
            // FIX: Cast window to any to access vendor-prefixed webkitAudioContext
            inputAudioContext.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
            // FIX: Cast window to any to access vendor-prefixed webkitAudioContext
            outputAudioContext.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

            mediaStream.current = await navigator.mediaDevices.getUserMedia({ audio: true });

            sessionPromise.current = ai.live.connect({
                model: 'gemini-2.5-flash-native-audio-preview-09-2025',
                callbacks: {
                    onopen: () => {
                        setAssistantStatus('listening');
                        const source = inputAudioContext.current!.createMediaStreamSource(mediaStream.current!);
                        scriptProcessor.current = inputAudioContext.current!.createScriptProcessor(4096, 1, 1);
                        
                        scriptProcessor.current.onaudioprocess = (audioProcessingEvent) => {
                            const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
                            // FIX: Used createBlob helper for audio encoding.
                            const pcmBlob = createBlob(inputData);
                            sessionPromise.current?.then((session) => {
                                session.sendRealtimeInput({ media: pcmBlob });
                            });
                        };
                        source.connect(scriptProcessor.current);
                        scriptProcessor.current.connect(inputAudioContext.current!.destination);
                    },
                    onmessage: async (message: LiveServerMessage) => {
                        if (message.serverContent?.outputTranscription) {
                             currentOutputTranscription.current += message.serverContent.outputTranscription.text;
                        }
                        if (message.serverContent?.inputTranscription) {
                             currentInputTranscription.current += message.serverContent.inputTranscription.text;
                        }

                        if (message.serverContent?.turnComplete) {
                            setTranscript(prev => [...prev, {user: currentInputTranscription.current, model: currentOutputTranscription.current}]);
                            currentInputTranscription.current = '';
                            currentOutputTranscription.current = '';
                        }
                        
                        const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
                        if (base64Audio && outputAudioContext.current) {
                            setAssistantStatus('speaking');
                            const audioBuffer = await decodeAudioData(decode(base64Audio), outputAudioContext.current, 24000, 1);
                            const source = outputAudioContext.current.createBufferSource();
                            source.buffer = audioBuffer;
                            source.connect(outputAudioContext.current.destination);
                            
                            nextStartTime.current = Math.max(nextStartTime.current, outputAudioContext.current.currentTime);
                            source.start(nextStartTime.current);
                            nextStartTime.current += audioBuffer.duration;
                            sources.current.add(source);
                            source.onended = () => {
                                sources.current.delete(source);
                                if (sources.current.size === 0) {
                                    setAssistantStatus('listening');
                                }
                            };
                        }

                        if (message.toolCall) {
                           for (const fc of message.toolCall.functionCalls) {
                                handleToolCall(fc);
                                sessionPromise.current?.then(session => {
                                  session.sendToolResponse({ functionResponses: { id: fc.id, name: fc.name, response: { result: "ok" } }});
                                });
                           }
                        }
                    },
                    onerror: (e: ErrorEvent) => {
                        console.error('Asistente Error:', e);
                        setAssistantStatus('error');
                        stopAssistant();
                    },
                    onclose: () => {
                       // stopAssistant(); // Already handled in stopAssistant
                    },
                },
                config: {
                    responseModalities: [Modality.AUDIO],
                    outputAudioTranscription: {},
                    inputAudioTranscription: {},
                    tools: [{functionDeclarations}],
                    systemInstruction: `Eres un asistente financiero amigable para la comunidad hispana. Tu objetivo es ayudar al usuario a completar este formulario financiero hablando con él en español. Guía al usuario a través del formulario sección por sección. Haz preguntas claras y utiliza las herramientas proporcionadas para actualizar el formulario a medida que te den la información. Sé conciso. Empieza saludando al usuario y preguntándole su nombre completo.`,
                },
            });

        } catch (error) {
            console.error('Error al iniciar el asistente:', error);
            setAssistantStatus('error');
        }
    }, [assistantStatus]);

    const stopAssistant = useCallback(() => {
        sessionPromise.current?.then(session => session.close());
        sessionPromise.current = null;
        
        mediaStream.current?.getTracks().forEach(track => track.stop());
        mediaStream.current = null;
        
        scriptProcessor.current?.disconnect();
        scriptProcessor.current = null;
        
        inputAudioContext.current?.close();
        outputAudioContext.current?.close();
        inputAudioContext.current = null;
        outputAudioContext.current = null;
        
        sources.current.forEach(source => source.stop());
        sources.current.clear();
        nextStartTime.current = 0;

        setAssistantStatus('idle');
    }, []);

    const toggleAssistant = () => {
        if (assistantStatus === 'idle' || assistantStatus === 'error') {
            startAssistant();
        } else {
            stopAssistant();
        }
    };
    
    useEffect(() => {
        return () => {
            if (assistantStatus !== 'idle') {
                stopAssistant();
            }
        };
    }, [assistantStatus, stopAssistant]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        console.log("Formulario Enviado:", formData);
        alert("Gracias por completar el formulario. Su información ha sido registrada.");
    };

    return (
        <div className="min-h-screen bg-gray-50 font-sans text-gray-800">
            <header className="bg-white shadow-md sticky top-0 z-10">
                <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-4 flex justify-between items-center">
                    <div>
                        <h1 className="text-3xl font-bold text-blue-700">VANTAGE</h1>
                        <p className="text-sm text-gray-500">FINANCIAL ALLIANCE</p>
                    </div>
                    <h1 className="text-xl md:text-2xl font-semibold text-gray-700 text-center">Formulario de Datos Financieros</h1>
                </div>
            </header>
            <main className="container mx-auto p-4 sm:p-6 lg:p-8">
                <form onSubmit={handleSubmit}>
                    <Section title="Información del Hogar">
                        <div className="grid md:grid-cols-2 gap-x-8">
                            <div>
                                <h3 className="text-xl font-semibold text-gray-700 mb-4">Cliente</h3>
                                <FormInput label="Nombre Completo" name="name" value={formData.client.name} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Edad" name="age" type="number" value={formData.client.age} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Celular" name="cell" type="tel" value={formData.client.cell} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Email" name="email" type="email" value={formData.client.email} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Dirección" name="address" value={formData.client.address} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Ciudad, Estado y Código Postal" name="cityStateZip" value={formData.client.cityStateZip} onChange={(e) => handlePersonChange('client', e)} />
                                <FormInput label="Empleador" name="employer" value={formData.client.employer} onChange={(e) => handlePersonChange('client', e)} />
                                <div className="grid grid-cols-2 gap-4">
                                  <FormInput label="Cargo" name="jobTitle" value={formData.client.jobTitle} onChange={(e) => handlePersonChange('client', e)} />
                                  <FormInput label="Años" name="years" type="number" value={formData.client.years} onChange={(e) => handlePersonChange('client', e)} />
                                </div>
                            </div>
                            <div>
                                <h3 className="text-xl font-semibold text-gray-700 mb-4">Cónyuge</h3>
                                <FormInput label="Nombre Completo" name="name" value={formData.spouse.name} onChange={(e) => handlePersonChange('spouse', e)} />
                                <FormInput label="Edad" name="age" type="number" value={formData.spouse.age} onChange={(e) => handlePersonChange('spouse', e)} />
                                <FormInput label="Celular" name="cell" type="tel" value={formData.spouse.cell} onChange={(e) => handlePersonChange('spouse', e)} />
                                <FormInput label="Email" name="email" type="email" value={formData.spouse.email} onChange={(e) => handlePersonChange('spouse', e)} />
                                <div className="mt-6 mb-4">
                                  <label className="flex items-center text-gray-700">
                                      <input type="checkbox" className="form-checkbox h-5 w-5 text-blue-600 rounded" checked={formData.addressSame} onChange={handleAddressSame} />
                                      <span className="ml-2">La dirección es la misma que la del cliente</span>
                                  </label>
                                </div>
                                <FormInput label="Dirección" name="address" value={formData.spouse.address} onChange={(e) => handlePersonChange('spouse', e)} disabled={formData.addressSame} />
                                <FormInput label="Ciudad, Estado y Código Postal" name="cityStateZip" value={formData.spouse.cityStateZip} onChange={(e) => handlePersonChange('spouse', e)} disabled={formData.addressSame} />
                                <FormInput label="Empleador" name="employer" value={formData.spouse.employer} onChange={(e) => handlePersonChange('spouse', e)} />
                                <div className="grid grid-cols-2 gap-4">
                                    <FormInput label="Cargo" name="jobTitle" value={formData.spouse.jobTitle} onChange={(e) => handlePersonChange('spouse', e)} />
                                    <FormInput label="Años" name="years" type="number" value={formData.spouse.years} onChange={(e) => handlePersonChange('spouse', e)} />
                                </div>
                            </div>
                        </div>
                        <div className="mt-8">
                             <h3 className="text-xl font-semibold text-gray-700 mb-4">Dependientes</h3>
                             <div className="grid md:grid-cols-2 gap-x-8 gap-y-4">
                                {formData.dependents.map((dep, index) => (
                                    <div key={index} className="grid grid-cols-3 gap-2 border-b pb-2">
                                        <FormInput label="Nombre" name="name" value={dep.name} onChange={(e) => handleDependentChange(index, e)} />
                                        <FormInput label="Relación" name="relationship" value={dep.relationship} onChange={(e) => handleDependentChange(index, e)} />
                                        <FormInput label="Edad" name="age" type="number" value={dep.age} onChange={(e) => handleDependentChange(index, e)} />
                                    </div>
                                ))}
                             </div>
                        </div>
                    </Section>

                    <Section title="Metas Financieras">
                        <p className="text-gray-600 mb-6">Indique sus metas financieras y el plazo en el que espera alcanzarlas.</p>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm text-left text-gray-500">
                                <thead className="text-xs text-gray-700 uppercase bg-gray-100">
                                    <tr>
                                        <th scope="col" className="px-6 py-3 rounded-l-lg">Meta</th>
                                        <th scope="col" className="px-6 py-3 text-center">Corto Plazo (&lt; 3 años)</th>
                                        <th scope="col" className="px-6 py-3 text-center">Mediano Plazo (3-10 años)</th>
                                        <th scope="col" className="px-6 py-3 text-center rounded-r-lg">Largo Plazo (&gt; 10 años)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {formData.goals.map((goal, index) => (
                                        <tr key={index} className="bg-white border-b hover:bg-gray-50">
                                            <th scope="row" className="px-6 py-4 font-medium text-gray-900 whitespace-nowrap">{goal.name}</th>
                                            <td className="px-6 py-4 text-center"><input type="checkbox" className="h-5 w-5 text-blue-600 form-checkbox rounded" checked={goal.shortTerm} onChange={() => handleGoalChange(index, 'shortTerm')} /></td>
                                            <td className="px-6 py-4 text-center"><input type="checkbox" className="h-5 w-5 text-blue-600 form-checkbox rounded" checked={goal.midTerm} onChange={() => handleGoalChange(index, 'midTerm')} /></td>
                                            <td className="px-6 py-4 text-center"><input type="checkbox" className="h-5 w-5 text-blue-600 form-checkbox rounded" checked={goal.longTerm} onChange={() => handleGoalChange(index, 'longTerm')} /></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                         <div className="mt-6">
                            <FormInput 
                                label="Otra Meta (especificar)"
                                name="otherGoal"
                                value={formData.otherGoal}
                                onChange={handleInputChange}
                                placeholder="Ej: Viajar por el mundo, comprar un auto nuevo, etc."
                            />
                        </div>
                    </Section>
                    
                    <div className="fixed bottom-6 right-6 z-50">
                        <button 
                            type="button" 
                            onClick={toggleAssistant}
                            className={`flex items-center justify-center w-16 h-16 rounded-full text-white shadow-lg transition-transform transform hover:scale-110 ${
                                assistantStatus === 'listening' || assistantStatus === 'speaking' ? 'bg-red-500' :
                                assistantStatus === 'connecting' ? 'bg-yellow-500' :
                                assistantStatus === 'error' ? 'bg-gray-600' :
                                'bg-blue-600'
                            }`}
                        >
                            {assistantStatus === 'connecting' ? 
                                <SpinnerIcon className="animate-spin h-8 w-8" /> : 
                                <MicrophoneIcon className="h-8 w-8" />
                            }
                        </button>
                    </div>

                    { (assistantStatus !== 'idle') &&
                        <div className="fixed bottom-24 right-6 w-80 bg-white rounded-lg shadow-2xl p-4 z-40 max-h-96 overflow-y-auto">
                            <p className="font-bold text-center mb-2">Asistente de IA</p>
                             <p className="text-sm text-gray-500 text-center mb-2">
                                { assistantStatus === 'connecting' ? 'Conectando...' : 
                                  assistantStatus === 'listening' ? 'Escuchando...' : 
                                  assistantStatus === 'speaking' ? 'Hablando...' : 
                                  assistantStatus === 'error' ? 'Error. Intente de nuevo.' :
                                   'Conectado'
                                }
                            </p>
                            <div className="space-y-2 text-sm">
                                {transcript.map((t, i) => (
                                    <div key={i}>
                                        <p><strong className="text-blue-600">Tú:</strong> {t.user}</p>
                                        <p><strong className="text-green-600">IA:</strong> {t.model}</p>
                                    </div>
                                ))}
                                {currentInputTranscription.current && <p><strong className="text-blue-600">Tú:</strong> {currentInputTranscription.current}</p>}
                                {currentOutputTranscription.current && <p><strong className="text-green-600">IA:</strong> {currentOutputTranscription.current}</p>}
                            </div>
                        </div>
                    }

                    <div className="flex justify-end mt-8">
                        <button type="submit" className="bg-blue-600 text-white font-bold py-3 px-8 rounded-lg hover:bg-blue-700 transition-colors">
                            Enviar Formulario
                        </button>
                    </div>
                </form>
            </main>
        </div>
    );
};

export default App;
